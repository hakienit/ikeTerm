import { expect, test } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

/**
 * Not a test: it writes the screenshots in `docs/assets/monitor/` that `docs/monitor.html` shows.
 * Run: `CAPTURE=1 npx playwright test capture-monitor`. Before: SUF=-before OUT=<this repo>/docs/assets/monitor.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/monitor");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1.5 });
const OUT = process.env.OUT ?? "docs/assets/monitor";
const SUF = process.env.SUF ?? "";

test("b9 delete", async ({ page }) => {
  const monitor = {
    id: "m1",
    name: "Bug của tôi",
    repo: "/r/app",
    kind: "issue",
    tool: "gitlab",
    params: { events: "new" },
    everySec: 120,
    on: false,
    target: null,
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  const item = (id: string) => ({ id, monitorId: "m1", at: Date.now(), lines: [{ text: id }], prompt: id });
  await installTauri(page, {
    monitorsJson: JSON.stringify({ monitors: [monitor], snapshots: { m1: {} }, lastRun: {}, errors: {}, events: [], inbox: [item("i1"), item("i2")] }),
  } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await panel.getByRole("button", { name: /Thao tác cho/ }).click();
  await page.getByRole("menuitem", { name: "Xoá" }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/01-b9-delete${SUF}.png`, clip: { x: 280, y: 200, width: 1080, height: 420 } });
});

/** A red frame around what changed, as the flow docs show it. */
const frame = (el: import("@playwright/test").Locator) => el.evaluate((e) => ((e as HTMLElement).style.outline = "3px solid #e11d48"));

const hostMonitor = (over: any) => ({
  repo: "/r/app",
  on: true,
  everySec: 300,
  kind: "issue",
  tool: "jira",
  params: { jql: "project = APP" },
  requests: [],
  workflow: "wf-fix",
  prompt: "{{events}}",
  lastRun: new Date().toISOString(),
  lastError: null,
  ...over,
});

test("h host monitors", async ({ page }) => {
  await installTauri(page, {
    hosts: [{ id: "h1", name: "Build box", destination: "me@build" }],
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf-fix", name: "Fix", description: "", stages: 1, steps: 1, builtin: false }],
    hostMonitors: {
      local: [hostMonitor({ id: "hm-1", name: "Bug Jira mới", rule: { perHour: 2, permissions: { mode: "acceptEdits" } }, ruleOn: false })],
      h1: [
        hostMonitor({
          id: "hm-2",
          name: "CI nhánh main",
          kind: "custom",
          tool: "shell",
          repo: "/srv/app",
          lastError: "Host này chưa có token linear:api",
          rule: { perHour: 2 },
          ruleOn: true,
          ruleHash: "x",
        }),
      ],
    },
  } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  const list = panel.getByTestId("host-monitors");
  await expect(list).toContainText("CI nhánh main");
  await frame(list);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/02-h1-host-list${SUF}.png`, clip: { x: 900, y: 40, width: 460, height: 520 } });
  await list.evaluate((e) => ((e as HTMLElement).style.outline = ""));
  // the form: where it runs, then the workflow and the rule a host monitor proposes
  await panel.getByRole("button", { name: "Monitor", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Host của máy này/ }).click();
  await page.getByRole("menuitemradio", { name: /Host của máy này/ }).click();
  await frame(dialog.getByText("Chạy ở", { exact: true }).first().locator(".."));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/03-h2-run-on${SUF}.png`, clip: { x: 280, y: 100, width: 800, height: 520 } });
  await dialog.getByRole("radio", { name: /app/ }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("radio", { name: /Tuỳ chỉnh/ }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByLabel("Lệnh", { exact: true }).fill("./list.sh");
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("button", { name: "Chọn…" }).click();
  await page.getByRole("menuitemradio", { name: "Fix" }).click();
  await dialog.getByRole("checkbox", { name: "Tự chạy không cần duyệt" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/04-h3-workflow-rule${SUF}.png`, clip: { x: 280, y: 60, width: 800, height: 700 } });
});

test("h6 webhook setup", async ({ page }) => {
  await installTauri(page, {
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf-fix", name: "Fix", description: "", stages: 1, steps: 1, builtin: false }],
    tailscale: { installed: true, running: true, name: "mac.tail1234.ts.net", serves: false, funnelTo: 8443 },
    hostMonitors: {
      local: [
        hostMonitor({
          id: "hm-1",
          name: "PR cần review",
          kind: "review",
          tool: "github",
          webhook: "github",
          webhookSecret: false,
          webhookPort: 47824,
          webhookAt: null,
          webhookRefused: 0,
        }),
        hostMonitor({
          id: "hm-2",
          name: "Issue Linear mới",
          webhook: "linear",
          webhookSecret: true,
          webhookPort: 47824,
          webhookAt: "2026-12-07T09:05:00Z",
          webhookRefused: 2,
        }),
      ],
    },
  } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  const list = panel.getByTestId("host-monitors");
  await expect(list).toContainText("Webhook chưa có secret");
  await frame(list);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/06-h6-webhook-card${SUF}.png`, clip: { x: 900, y: 40, width: 460, height: 420 } });
  await list.evaluate((e) => ((e as HTMLElement).style.outline = ""));
  await panel
    .getByTestId("host-monitor-hm-1")
    .getByRole("button", { name: /Thao tác cho/ })
    .click();
  await page.getByRole("menuitem", { name: "Webhook…" }).click();
  const setup = page.getByTestId("webhook-setup");
  // a click by Playwright scrolls the steps to the button first; a user's does not
  await setup.getByRole("button", { name: "Tạo secret", exact: true }).dispatchEvent("click");
  await expect(setup.getByTestId("webhook-secret")).toBeVisible();
  await page.waitForTimeout(400);
  await setup.screenshot({ path: `${OUT}/07-h6-webhook-setup${SUF}.png` });
});
