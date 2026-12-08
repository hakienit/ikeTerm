import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. More frames of the Monitor module (docs/design/manifest.js): the card menu, the last steps of the form, the
 * inbox's other-tab menu and the monitors a host keeps. Mock data only.
 * Run: `CAPTURE=1 npx playwright test capture-design-monitor-more --workers=1 --timeout=20000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const monitor = (over: any = {}) => ({
  id: "m1",
  name: "API health check",
  repo: "/r/app",
  kind: "ci",
  tool: "github",
  params: { events: "fail,merged" },
  everySec: 300,
  on: true,
  target: { sessionId: "s1", name: "Claude" },
  deliver: "auto",
  whenClosed: "hold",
  template: "{{events}}",
  ...over,
});
const store = (over: any = {}) =>
  JSON.stringify({ monitors: [monitor()], snapshots: { m1: {} }, lastRun: { m1: Date.now() }, errors: {}, events: [], inbox: [], pending: {}, ...over });

async function openMonitor(page: Page) {
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await expect(panel).toBeVisible();
  return panel;
}
const next = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("button", { name: t("Tiếp") }).click();

/** The form, new monitor: this repo, CI/CD, GitHub, then as many steps on as asked (1 is the project step). `runOn` picks the host. */
async function form(page: Page, steps: number, over: any = {}, runOn?: RegExp) {
  await bootApp(page, { monitorsJson: store(), hosts: [{ id: "h1", name: "build-box", destination: "dev@build-box" }], ...over });
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  if (runOn) {
    await dialog
      .getByText(/^This machine.s host/)
      .first()
      .click();
    await page.getByText(runOn).first().click();
  }
  await dialog.getByRole("radio", { name: "app" }).click();
  for (let i = 1; i < steps; i++) {
    if (i === 2) await dialog.getByRole("radio").nth(2).click();
    if (i === 3) await dialog.getByRole("radio").nth(0).click();
    await next(dialog);
    await page.waitForTimeout(200);
  }
  return { panel, dialog };
}

test("monitor.menu", async ({ page }) => {
  await bootApp(page, { monitorsJson: store() });
  const panel = await openMonitor(page);
  await expect(panel.getByText("API health check")).toBeVisible();
  await page
    .getByRole("button", { name: /^Actions for/ })
    .first()
    .click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await saveFrame(page, "monitor.menu", {
    B5: page.getByRole("menuitem", { name: t("Chạy ngay") }),
    B7: page.getByRole("menuitem", { name: t("Nhân bản") }),
    B8: page.getByRole("menuitem", { name: t("Lịch sử sự kiện") }),
    B9: page.getByRole("menuitem", { name: /Delete/i }),
  });
});

test("monitor.dialog.target", async ({ page }) => {
  const { dialog } = await form(page, 5, {}, /^In the app/);
  await saveFrame(page, "monitor.dialog.target", { C5: dialog.getByText(/^Receiving tab/) });
});

const flows = { hostWorkflows: true, wfWorkflows: [{ id: "wf-a", name: "Triage and fix", description: "", stages: 1, steps: 1, builtin: false }] };

test("monitor.dialog.host-run", async ({ page }) => {
  const { dialog } = await form(page, 5, flows);
  await saveFrame(page, "monitor.dialog.host-run", {
    H3: dialog.getByText(/^Workflow$/),
    H6: dialog.getByText(/^Wake by webhook/),
  });
});

test("monitor.dialog.dry-run", async ({ page }) => {
  const { dialog } = await form(page, 5, flows);
  await dialog.getByText("Choose…").first().click();
  await page.getByText("Triage and fix").first().click();
  await next(dialog);
  await saveFrame(page, "monitor.dialog.dry-run", {
    C6: dialog.getByText(/^Sample prompt/),
    C7: dialog.getByRole("button", { name: /Save and start/ }),
  });
});

test("monitor.dialog.run-on", async ({ page }) => {
  const { dialog } = await form(page, 1);
  await dialog
    .getByText(/^This machine.s host/)
    .first()
    .click();
  await expect(page.getByText(/^Host build-box/)).toBeVisible();
  await saveFrame(page, "monitor.dialog.run-on", { H2: page.getByText(/^Host build-box/) });
});

test("monitor.inbox.other-tab", async ({ page }) => {
  const m = monitor({ target: { sessionId: "s9", name: "Gone tab" } });
  await bootApp(page, {
    monitorsJson: store({
      monitors: [m],
      inbox: [{ id: "i1", monitorId: "m1", at: Date.now(), lines: [{ text: "Issue #42 needs attention" }], prompt: "Ticket update" }],
    }),
  });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await expect(page.getByRole("option", { name: "Claude" })).toHaveCount(0);
  const panel = await openMonitor(page);
  await panel.getByRole("tab", { name: t("Hộp thư") }).click();
  await panel.getByRole("button", { name: t("Tab khác") }).click();
  const item = page.getByRole("menuitem", { name: "Claude" });
  await expect(item).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "monitor.inbox.other-tab", { E5: item });
});

const hostMon = (over: any = {}) => ({
  id: "hm-1",
  name: "Bugs",
  repo: "/r/app",
  on: true,
  everySec: 300,
  kind: "custom",
  tool: "shell",
  params: { command: "./list.sh" },
  requests: [],
  workflow: "wf-a",
  prompt: "{{events}}",
  rule: null,
  lastError: null,
  ...over,
});

test("monitor.dialog.host-token", async ({ page }) => {
  await bootApp(page, {
    jira: { host: "acme.atlassian.net", flavor: "cloud", email: "a@b.c" },
    secrets: ["jira:acme.atlassian.net"],
    hosts: [{ id: "h1", name: "Build box", destination: "me@build" }],
    remote: { h1: { workflows: [{ id: "wf-fix", name: "Fix", description: "", stages: 1, steps: 1, builtin: false }], runs: [], gates: [] } },
    hostMonitorTest: [],
  } as any);
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog").first();
  await dialog
    .getByText(/^This machine.s host/)
    .first()
    .click();
  await page
    .getByText(/^Host Build box/)
    .first()
    .click();
  await dialog.getByLabel(t("Thư mục trên host đó")).fill("/srv/app");
  await next(dialog);
  await dialog.getByRole("radio", { name: /^Issue \/ ticket/ }).click();
  await next(dialog);
  await next(dialog);
  await next(dialog);
  await dialog.getByText("Choose…").first().click();
  await page.getByText("Fix", { exact: true }).first().click();
  await next(dialog);
  const ask = page.getByRole("dialog", { name: t("Gửi token sang host") });
  await expect(ask).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "monitor.dialog.host-token", { H4: ask.getByText(/^Send this machine.s token/) });
});

test("monitor.host.card", async ({ page }) => {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: flows.wfWorkflows,
    hostMonitors: { local: [hostMon({ webhook: "github", webhookSecret: false, webhookPort: 47824 })] },
  } as any);
  const panel = await openMonitor(page);
  const row = panel.getByTestId("host-monitor-hm-1");
  await expect(row).toContainText(/Webhook/);
  await row.getByRole("button", { name: /^Actions for/ }).click();
  const hook = page.getByRole("menuitem", { name: /^Webhook/ });
  await expect(hook).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "monitor.host.card", { H6: hook });
});

test("monitor.host.webhook", async ({ page }) => {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: flows.wfWorkflows,
    hostMonitors: { local: [hostMon({ webhook: "github", webhookSecret: false, webhookPort: 47824 })] },
  } as any);
  const panel = await openMonitor(page);
  await panel
    .getByTestId("host-monitor-hm-1")
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: /^Webhook/ }).click();
  const setup = page.getByTestId("webhook-setup");
  await expect(setup).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "monitor.host.webhook", { H6: setup });
});

test("monitor.host.error", async ({ page }) => {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: flows.wfWorkflows,
    hostMonitors: { local: [hostMon({ lastError: "token linear:api is not on this host", rule: { perHour: 2 }, ruleOn: true })] },
  } as any);
  const panel = await openMonitor(page);
  await expect(panel).toContainText(/1 failing/);
  await saveFrame(page, "monitor.host.error", { H5: panel.getByTestId("host-monitor-hm-1") });
});

test("monitor.host.no-webhook", async ({ page }) => {
  await bootApp(page, { hostNoWebhook: true, hostWorkflows: true, wfWorkflows: flows.wfWorkflows, hostMonitors: { local: [hostMon()] } } as any);
  const panel = await openMonitor(page);
  const row = panel.getByTestId("host-monitor-hm-1");
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await expect(page.getByRole("menuitem", { name: /^Webhook/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^Edit/ }).click();
  const dialog = page.getByRole("dialog");
  await next(dialog);
  await dialog.getByText(/^No: run on the schedule only/).click();
  await page.getByRole("menuitemradio", { name: "Linear" }).click();
  await next(dialog);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const note = page.getByText(/does not take webhooks yet/);
  await expect(note).toBeVisible();
  await saveFrame(page, "monitor.host.no-webhook", { H7: note });
});

test("monitor.dialog.cancel", async ({ page }) => {
  const { dialog } = await form(page, 3);
  const cancel = dialog.getByRole("button", { name: t("Hủy") });
  await expect(cancel).toBeVisible();
  await saveFrame(page, "monitor.dialog.cancel", { C8: cancel });
});

test("monitor.host.list", async ({ page }) => {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: flows.wfWorkflows,
    hostMonitors: { local: [hostMon(), hostMon({ id: "hm-2", name: "Deploys", everySec: 600 })] },
  } as any);
  const panel = await openMonitor(page);
  const row = panel.getByTestId("host-monitor-hm-1");
  await expect(row).toBeVisible();
  await expect(panel.getByTestId("host-monitor-hm-2")).toBeVisible();
  await saveFrame(page, "monitor.host.list", { H1: row });
});
