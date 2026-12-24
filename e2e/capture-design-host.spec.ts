import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import { emit, type Fake } from "./mock";

/**
 * Not a test: IKE-238. Saves the frames of FRD 8, Host (docs/design/manifest.js), from mock data only: the sandbox card and the
 * Desktops of Settings › Agent, what quitting does, and the banner of a host that did not start. A frame is saved only when the
 * control of every requirement it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-host --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const wf = { id: "wf-a", name: "Build", description: "", stages: 1, steps: 1, builtin: false };
const runs = { hostWorkflows: true, wfWorkflows: [wf], wfRuns: [] } as Fake;
const key = (publicKey: string, label: string, accepted: boolean) => ({ publicKey, label, accepted, addedAt: "2026-12-07T00:00:00Z" });

async function agentSettings(page: Page, fake: Fake = {}) {
  // a host with the limit of runs: with none, the card shows the line of an old host
  // V3-7: a host without records shows the old-host line too; told, so the one-time notice is not over the card
  await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await bootApp(page, { ...runs, places: { local: { going: 0 } }, records: { local: {} }, ...fake } as Fake);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: "Agent", exact: true })
    .click();
  await page.waitForTimeout(500);
}
/** The Run workflow dialog of Agents › Workflows. */
async function runDialog(page: Page) {
  await page.keyboard.press("Escape");
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: "Workflows", exact: true })
    .click();
  await page
    .getByTestId("workflow-runs")
    .getByRole("button", { name: t("Chạy quy trình") })
    .click();
  return page.getByRole("dialog");
}

test("host.sandbox.on", async ({ page }) => {
  await agentSettings(page);
  await expect(page.getByRole("switch", { name: t("Sandbox") })).toBeChecked();
  await saveFrame(page, "host.sandbox.on", { "FR-H5": page.getByRole("textbox", { name: t("Domain được ra mạng") }) });
});

test("host.limit", async ({ page }) => {
  await agentSettings(page, { places: { local: { limit: 2, going: 1 } } } as any);
  await expect(page.getByTestId("run-limit")).toContainText("1/2");
  await saveFrame(page, "host.limit", { "FR-H20": page.getByTestId("run-limit-input") });
});

test("host.records", async ({ page }) => {
  await agentSettings(page);
  const row = page.getByTestId("record-keep");
  await expect(row).toBeChecked();
  await row.scrollIntoViewIfNeeded();
  await saveFrame(page, "host.records", { "FR-H21": row });
});

test("host.records.off-confirm", async ({ page }) => {
  await agentSettings(page);
  await page.getByTestId("record-keep").click();
  await saveFrame(page, "host.records.off-confirm", {
    "FR-H21": page.getByRole("dialog").getByRole("button", { name: t("Tắt và xóa"), exact: true }),
  });
});

test("host.sandbox.off-confirm", async ({ page }) => {
  await agentSettings(page);
  await page.getByRole("switch", { name: t("Sandbox") }).click();
  await saveFrame(page, "host.sandbox.off-confirm", { "FR-H5": page.getByRole("dialog").getByRole("button", { name: t("Tắt"), exact: true }) });
});

test("host.sandbox.unfenced", async ({ page }) => {
  await agentSettings(page, { sandbox: { off: true, onlyFenced: true } } as any);
  await saveFrame(page, "host.sandbox.unfenced", { "FR-H5": page.getByTestId("sandbox-unfenced") });
});

test("host.sandbox.missing", async ({ page }) => {
  await agentSettings(page, { sandbox: { missing: "userns" } } as any);
  await saveFrame(page, "host.sandbox.missing", { "FR-H5": page.getByTestId("sandbox-unfenced") });
});

test("host.sandbox.windows", async ({ page }) => {
  await agentSettings(page, { sandbox: { missing: "windows" } } as any);
  await saveFrame(page, "host.sandbox.windows", { "FR-H5": page.getByTestId("sandbox-unfenced") });
});

test("host.sandbox.run-warning", async ({ page }) => {
  await bootApp(page, { ...runs, sandbox: { off: true } } as any);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  const dialog = await runDialog(page);
  await saveFrame(page, "host.sandbox.run-warning", { "FR-H5": dialog.getByTestId("sandbox-warning") });
});

test("host.desktops.list", async ({ page }) => {
  await agentSettings(page, {
    desktop: { state: "accepted", me: "k1", keys: [key("k1", "Mac", true), key("k2", "Mac (dev)", false), key("k3", "Old", true)] },
  } as any);
  await expect(page.getByTestId("desktop-key")).toHaveCount(3);
  await saveFrame(page, "host.desktops.list", { "FR-H3": page.getByTestId("desktop-key").nth(1) });
});

test("host.desktops.remove-confirm", async ({ page }) => {
  await agentSettings(page, { desktop: { state: "accepted", me: "k1", keys: [key("k1", "Mac", true), key("k3", "Old", true)] } } as any);
  await page
    .getByTestId("desktop-key")
    .nth(1)
    .getByRole("button", { name: t("Bỏ") })
    .click();
  await saveFrame(page, "host.desktops.remove-confirm", { "FR-H3": page.getByRole("dialog").getByRole("button", { name: t("Bỏ"), exact: true }) });
});

test("host.desktops.unaccepted", async ({ page }) => {
  await bootApp(page, { ...runs, desktop: { state: "waiting", keys: [] } } as any);
  const dialog = await runDialog(page);
  await saveFrame(page, "host.desktops.unaccepted", { "FR-H3": dialog.getByTestId("desktop-unaccepted") });
});

test("host.lifecycle.settings", async ({ page }) => {
  await agentSettings(page);
  await saveFrame(page, "host.lifecycle.settings", {
    "FR-H1": page.getByRole("switch", { name: t("Host tự chạy khi đăng nhập") }),
  });
});

test("host.lifecycle.quit", async ({ page }) => {
  await agentSettings(page);
  await saveFrame(page, "host.lifecycle.quit", { "FR-H1": page.getByRole("group", { name: t("Khi thoát app mà terminal còn chạy") }) });
});

test("host.lifecycle.down", async ({ page }) => {
  await bootApp(page, { hostDown: "no data folder or executable" } as any);
  await expect(page.getByTestId("host-lost-banner")).toContainText("no data folder or executable", { timeout: 8000 });
  await saveFrame(page, "host.lifecycle.down", { "FR-H1": page.getByTestId("host-lost-banner").getByRole("button", { name: t("Thử lại") }) });
});

test("host.lifecycle.autostart-error", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await bootApp(page, { hostAutostartError: "systemctl: no systemd here", places: { local: { going: 0 } }, records: { local: {} } } as any);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  await page.getByRole("switch", { name: t("Host tự chạy khi đăng nhập") }).click();
  // the save bar's "Lưu" is the form's submit; the run-limit row has one of its own
  await page
    .getByRole("button", { name: t("Lưu"), exact: true })
    .and(page.locator("[type=submit]"))
    .click();
  await saveFrame(page, "host.lifecycle.autostart-error", { "FR-H1": page.getByText(/systemctl: no systemd here/) });
});

test("host.lifecycle.recovering", async ({ page }) => {
  // a fake clock: the banner counts down 1 s, then 2 s while the recovery fails
  await page.clock.install();
  await bootApp(page, { recoverError: "no host yet" } as any);
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 50));
  await emit(page, "host-lost", { sessions: [] });
  const banner = page.getByTestId("host-lost-banner");
  await expect(banner).toContainText("Recovering by itself in 1 s");
  await page.clock.runFor(1100);
  await expect(banner).toContainText("Recovering by itself in 2 s");
  await saveFrame(page, "host.lifecycle.recovering", { "FR-H1": banner.getByText(t("Tự khôi phục sau {n} giây.", { n: 2 })) });
});
