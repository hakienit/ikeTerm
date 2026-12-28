import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, installTauri, type Fake } from "./mock";
import { english, saveFrame } from "./design-frame";
import { en } from "../src/lib/en";

/** The English of a Vietnamese label: the frames are in English. */
const t = (vi: string, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), en[vi] ?? vi);

/**
 * Not a test: IKE-238. Saves the frames of the Settings module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-settings --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const row = (n: number) => ({
  sessionId: `s${n}`,
  cwd: `/r/app${n % 2 ? "" : "-wt"}`,
  branch: "main",
  model: n % 2 ? "claude-sonnet-5-5" : "claude-haiku-5-5",
  started: "2026-12-08T08:00:00Z",
  last: "2026-12-08T09:00:00Z",
  turns: 12 * n,
  input: 40000 * n,
  output: 9000 * n,
  cacheCreate: 20000 * n,
  cacheRead: 300000 * n,
});
const fake = {
  // a host with the limit of runs: with none, the sandbox card of Agent shows the line of an old host
  places: { local: { going: 0 } },
  // and with records: with none, the card shows the line of an old host there too
  records: { local: {} },
  presets: [
    { name: "Shell", command: [] },
    { name: "Claude", command: ["claude"] },
    { name: "Claude (plan)", command: ["claude", "--permission-mode", "plan"] },
  ],
  snippets: [
    { name: "Review", text: "Review the diff of this branch and list risks." },
    { name: "Tests", text: "Run the tests of the files changed and fix failures." },
  ],
  accounts: [
    { id: "a1", source: "system", configDir: "/home/dev/.claude", email: "dev@example.com", active: true },
    { id: "a2", source: "own", configDir: "/home/dev/.iketerm/claude-profiles/work", email: "work@example.com", active: false },
  ],
  claudeAccounts: true,
  deviceProfiles: [{ id: "d1", email: "other@example.com", configDir: "/home/dev/.other", imported: false }],
  usage: [1, 2, 3, 4].map(row),
} as Fake;

async function boot(page: Page, over: Fake = {}) {
  await english(page);
  await installTauri(page, { ...fake, ...over } as any);
  // the one-time notice of records would lie over a corner of each frame
  await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
async function settings(page: Page, section?: string, over: Fake = {}) {
  await boot(page, over);
  await page.getByRole("button", { name: t("Cài đặt"), exact: true }).click();
  if (section)
    await page
      .getByRole("navigation", { name: t("Mục cài đặt") })
      .getByRole("button", { name: section, exact: true })
      .click();
  await page.waitForTimeout(400);
}
const text = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("settings.appearance", async ({ page }) => {
  await settings(page, t("Giao diện"));
  await saveFrame(page, "settings.appearance", {
    A1: page.getByRole("radiogroup", { name: t("Ngôn ngữ") }),
    A2: page.getByRole("radiogroup", { name: t("Chủ đề") }),
    A3: text(page, t("Cỡ giao diện")),
    A4: text(page, t("Mật độ")),
    // the way back to the app, in the header of every section
    S3: button(page, t("Quay lại")),
  });
});

test("settings.terminal", async ({ page }) => {
  await settings(page, t("Terminal"));
  await saveFrame(page, "settings.terminal", {
    B1: page.getByLabel(t("Cỡ chữ")).first(),
    B2: page.getByLabel(t("Font")).first(),
  });
});

test("settings.notifications", async ({ page }) => {
  await settings(page, t("Thông báo"));
  await saveFrame(page, "settings.notifications", {
    C1: page.locator("#set-notify-done"),
    C2: page.locator("#set-notify-waiting"),
    C3: text(page, t("Thử thông báo")),
  });
});

test("settings.shortcuts", async ({ page }) => {
  await settings(page, t("Phím tắt"));
  await saveFrame(page, "settings.shortcuts", { D1: page.getByRole("heading", { name: t("Phím tắt") }) });
});

test("settings.agent", async ({ page }) => {
  await settings(page, "Agent");
  await saveFrame(page, "settings.agent", {
    E1: button(page, t("Dò lại")),
    E2: text(page, t("Tham số mặc định")),
    E3: text(page, t("Biến môi trường")),
    E4: text(page, t("Ngưỡng agent chạy cùng lúc")),
    E5: text(page, t("Fullscreen cho tab Claude")),
  });
});

// the switch sits in Agent, under the fullscreen row (AC35); the flow id is the one the EM gives it in docs/settings.html
test("settings.terminal-images", async ({ page }) => {
  await settings(page, "Agent");
  await expect(page.locator("#set-images")).toBeChecked();
  await saveFrame(page, "settings.terminal-images", { E6: page.locator("#set-images") });
});

test("settings.agent.dirty", async ({ page }) => {
  await settings(page, "Agent");
  await page.locator("#set-args").fill("--model claude-haiku-5-5");
  await saveFrame(page, "settings.agent.dirty", { S1: button(page, t("Lưu")).and(page.locator("[type=submit]")), S2: button(page, t("Bỏ thay đổi")) });
});

test("settings.accounts", async ({ page }) => {
  await settings(page, t("Tài khoản"));
  await saveFrame(page, "settings.accounts", {
    F1: button(page, t("Thêm tài khoản")),
    F2: text(page, t("Tài khoản tìm thấy")),
    F3: button(page, t("Nhập vào ikeTerm")),
    F4: button(page, /^Use /),
  });
});

test("settings.worktree", async ({ page }) => {
  await settings(page, "Worktree");
  await saveFrame(page, "settings.worktree", {
    G1: text(page, t("Tự đổi tên nhánh theo việc")),
    G2: text(page, t("Giữ primary cập nhật")),
    G3: button(page, t("Chọn thư mục…")),
    G4: text(page, t("Lệnh chạy sau khi tạo worktree")),
    G5: text(page, t("Lệnh của bảng so sánh")),
  });
});

test("settings.presets", async ({ page }) => {
  await settings(page, t("Preset"));
  await saveFrame(page, "settings.presets", {
    H1: page.getByLabel(t("Tên {kind} {n}", { kind: "preset", n: 1 })),
    H2: button(page, t("Thêm preset")),
    H3: page.getByLabel(t("Lệnh preset {n}", { n: 2 })),
    H4: button(page, t("Xóa {kind} {n}", { kind: "preset", n: 2 })),
    H5: button(page, t("Đưa {kind} {n} lên", { kind: "preset", n: 2 })),
  });
});

test("settings.snippets", async ({ page }) => {
  await settings(page, t("Prompt đã lưu"));
  await saveFrame(page, "settings.snippets", {
    I1: page.getByLabel(t("Tên {kind} {n}", { kind: "snippet", n: 1 })),
    I2: button(page, t("Thêm prompt")),
    I3: page.getByLabel(t("Nội dung prompt {n}", { n: 2 })),
    I4: button(page, t("Xóa {kind} {n}", { kind: "snippet", n: 2 })),
    I5: button(page, t("Đưa {kind} {n} lên", { kind: "snippet", n: 2 })),
  });
});

test("settings.usage", async ({ page }) => {
  await settings(page, "Usage");
  await saveFrame(page, "settings.usage", {
    K1: button(page, t("7 ngày")),
    K2: text(page, t("Theo worktree")),
    K3: text(page, t("Theo session")),
    K4: text(page, t("Theo model")),
  });
});

test("settings.about", async ({ page }) => {
  await settings(page, t("Giới thiệu"));
  await saveFrame(page, "settings.about", {
    J1: text(page, t("Phiên bản đang chạy.")),
    J2: text(page, /config\.json/),
  });
});

test("settings.search", async ({ page }) => {
  await settings(page);
  await page.getByLabel(t("Tìm cài đặt")).fill("preset");
  await page.waitForTimeout(400);
  await saveFrame(page, "settings.search", { S4: page.getByLabel(t("Tìm cài đặt")) });
});

test("settings.update", async ({ page }) => {
  await boot(page, { update: { version: "0.0.16", body: "Fixes and polish." } });
  await saveFrame(page, "settings.update", { L2: button(page, /Update/) });
});

/** A Claude tab and its Quick Actions panel (the panel needs one). */
async function quick(page: Page) {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "s1", name: null } } } as any);
  await page.keyboard.press(`${isMacRun ? "Meta" : "Control"}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("button", { name: t("Thao tác nhanh") }).click();
  const panel = page.getByRole("complementary", { name: t("Thao tác nhanh") });
  await expect(panel).toBeVisible();
  return panel;
}

test("settings.quick-actions", async ({ page }) => {
  const panel = await quick(page);
  await saveFrame(page, "settings.quick-actions", {
    M5: panel.getByText("/compact"),
  });
});

test("settings.quick-actions.edit", async ({ page }) => {
  const panel = await quick(page);
  await panel.getByRole("button", { name: t("Sửa"), exact: true }).click();
  await page.waitForTimeout(300);
  await saveFrame(page, "settings.quick-actions.edit", {
    M2: panel.getByRole("button", { name: /^Edit / }),
    M3: panel.getByRole("button", { name: /^Delete / }),
    // a row is dragged by itself while the panel is in edit mode
    M4: panel.locator('[draggable="true"]'),
  });
});

test("settings.quick-actions.add", async ({ page }) => {
  const panel = await quick(page);
  await panel.getByRole("button", { name: t("Thêm thao tác") }).click();
  await saveFrame(page, "settings.quick-actions.add", { M1: panel.getByRole("form", { name: t("Thêm thao tác") }) });
});
