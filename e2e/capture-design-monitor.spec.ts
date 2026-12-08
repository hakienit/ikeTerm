import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the Monitor module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-monitor --workers=1 --timeout=20000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

/** Realistic monitor fixture with English names. */
const monitor = (over: any = {}) => ({
  id: `m${Math.random().toString(36).slice(2, 9)}`,
  name: "Main feature branch",
  repo: "/r/app",
  kind: "ci" as const,
  tool: "github" as const,
  params: { events: "fail,merged" },
  everySec: 300,
  on: true,
  target: { sessionId: "s1", name: "Claude" },
  deliver: "auto" as const,
  whenClosed: "hold" as const,
  template: "{{events}}",
  ...over,
});

async function openMonitor(page: Page) {
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await expect(panel).toBeVisible();
  return panel;
}

// === Group A: Panel Monitor ===

test("monitor.open", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);

  await saveFrame(page, "monitor.open", {
    A1: panel.getByRole("tab", { name: t("Monitor") }),
  });
});

test("monitor.close", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("button", { name: t("Đóng panel Monitor") }).click();
  await expect(page.getByRole("complementary", { name: "Monitor" })).not.toBeVisible();

  await saveFrame(page, "monitor.close", {
    A2: page.locator("main").first(),
  });
});

test("monitor.resize", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);

  await saveFrame(page, "monitor.resize", {
    A3: panel.locator("[role=separator]"),
  });
});

// === Group B: Monitor List ===

test("monitor.list", async ({ page }) => {
  const m1 = monitor({ name: "API health check", on: true });
  const m2 = monitor({ id: "m2", name: "Issue inbox", on: false });
  const monitorsJson = JSON.stringify({
    monitors: [m1, m2],
    snapshots: { [m1.id]: {}, m2: {} },
    lastRun: { [m1.id]: Date.now(), m2: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);

  await saveFrame(page, "monitor.list", {
    B1: panel.getByRole("button", { name: t("Project") }),
    B2: panel.getByRole("button", { name: "", exact: false }).nth(3),
    B3: panel.getByText(t("{count} đang chạy", { count: 1 })),
    B6: panel.getByText("API health check"),
  });
});

test("monitor.list.error", async ({ page }) => {
  const m = monitor({ name: "Broken monitor" });
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: { [m.id]: "Timeout: exceeded 30 seconds" },
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);

  await saveFrame(page, "monitor.list.error", {
    B10: panel.getByText("Timeout: exceeded 30 seconds"),
  });
});

test("monitor.filter.project", async ({ page }) => {
  const m1 = monitor({ repo: "/r/app", name: "App monitor" });
  const m2 = monitor({ id: "m2", repo: "/r/lib", name: "Lib monitor" });
  const monitorsJson = JSON.stringify({
    monitors: [m1, m2],
    snapshots: { [m1.id]: {}, m2: {} },
    lastRun: { [m1.id]: Date.now(), m2: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("button", { name: t("Project") }).click();

  await saveFrame(page, "monitor.filter.project", {
    B1: page.getByRole("menuitemradio").nth(0),
  });
});

test("monitor.toggle", async ({ page }) => {
  const m = monitor({ on: true });
  const m2 = monitor({ id: "m2", on: false });
  const monitorsJson = JSON.stringify({
    monitors: [m, m2],
    snapshots: { [m.id]: {}, m2: {} },
    lastRun: { [m.id]: Date.now(), m2: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);

  // Find monitor row and locate the toggle switch
  const monitorRow = panel.getByText("Main feature branch");
  const toggleButton = monitorRow
    .locator("..")
    .getByRole("button")
    .filter({ has: page.locator("[role=switch]") });

  await saveFrame(page, "monitor.toggle", {
    B4: monitorRow.locator(".."),
  });
});

// === Group D: Events ===

test("monitor.events", async ({ page }) => {
  const m = monitor();
  const now = Date.now();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: now },
    errors: {},
    events: [
      {
        id: "e1",
        monitorId: m.id,
        at: now - 1000,
        text: "Pipeline passed",
        status: "sent" as const,
      },
    ],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("tab", { name: t("Sự kiện") }).click();

  await saveFrame(page, "monitor.events", {
    D1: panel.getByRole("tab", { name: t("Sự kiện") }),
    D3: panel.getByText("Pipeline passed"),
  });
});

test("monitor.events.timeline", async ({ page }) => {
  const m = monitor();
  const now = Date.now();
  const yesterday = now - 86400000;
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: now },
    errors: {},
    events: [
      { id: "e1", monitorId: m.id, at: now, text: "Today event", status: "sent" as const },
      {
        id: "e2",
        monitorId: m.id,
        at: yesterday,
        text: "Yesterday event",
        status: "sent" as const,
      },
    ],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("tab", { name: t("Sự kiện") }).click();

  await saveFrame(page, "monitor.events.timeline", {
    D2: panel.getByText(t("Hôm nay")),
  });
});

// === Group E: Inbox ===

test("monitor.inbox", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [
      {
        id: "i1",
        monitorId: m.id,
        at: Date.now(),
        lines: [{ text: "Issue #42 needs attention" }],
        prompt: "Ticket update",
      },
    ],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("tab", { name: t("Hộp thư") }).click();

  await saveFrame(page, "monitor.inbox", {
    E1: panel.getByRole("tab", { name: t("Hộp thư") }),
    E2: panel.getByText(t("Hôm nay")),
  });
});

test("monitor.inbox.buttons", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [
      {
        id: "i1",
        monitorId: m.id,
        at: Date.now(),
        lines: [{ text: "Issue #42 needs attention" }],
        prompt: "Ticket update",
      },
    ],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel.getByRole("tab", { name: t("Hộp thư") }).click();

  await saveFrame(page, "monitor.inbox.buttons", {
    E3: panel.getByRole("button", { name: t("Đánh dấu đã đọc tất cả") }),
    E4: panel.getByRole("button", { name: t("Gửi tới") }).first(),
    E6: panel.getByRole("button", { name: t("Bỏ qua") }).first(),
  });
});

// === Group C: Create and Edit Dialog ===

test("monitor.dialog.step1", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");

  await saveFrame(page, "monitor.dialog.step1", {
    C1: dialog.getByRole("radiogroup", { name: t("Project") }),
  });
});

test("monitor.dialog.step2", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");

  await dialog.getByRole("radio", { name: "app" }).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();

  await saveFrame(page, "monitor.dialog.step2", {
    C2: dialog.getByRole("radiogroup", { name: t("Loại") }),
  });
});

test("monitor.dialog.step3", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");

  await dialog.getByRole("radio", { name: "app" }).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();
  await dialog.getByRole("radio").nth(0).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();

  await saveFrame(page, "monitor.dialog.step3", {
    C3: dialog.getByRole("radiogroup", { name: "Tool" }),
  });
});

test("monitor.dialog.step4", async ({ page }) => {
  const m = monitor();
  const monitorsJson = JSON.stringify({
    monitors: [m],
    snapshots: { [m.id]: {} },
    lastRun: { [m.id]: Date.now() },
    errors: {},
    events: [],
    inbox: [],
    pending: {},
  });
  await bootApp(page, { monitorsJson });
  const panel = await openMonitor(page);
  await panel
    .getByRole("button", { name: t("Monitor") })
    .filter({ has: page.locator("svg") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");

  await dialog.getByRole("radio", { name: "app" }).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();
  await dialog.getByRole("radio").nth(0).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();
  await dialog.getByRole("button", { name: t("Tiếp") }).click();

  await saveFrame(page, "monitor.dialog.step4", {
    C4: dialog.getByLabel(t("Tên")),
  });
});
