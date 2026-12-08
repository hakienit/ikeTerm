import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";
import { saveFrame } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the Settings module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-settings --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1 });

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
  await installTauri(page, { ...fake, ...over } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
async function settings(page: Page, section?: string, over: Fake = {}) {
  await boot(page, over);
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  if (section) await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: section, exact: true }).click();
  await page.waitForTimeout(400);
}
const text = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("settings.appearance", async ({ page }) => {
  await settings(page, "Giao diện");
  await saveFrame(page, "settings.appearance", {
    A1: page.getByRole("radiogroup", { name: "Ngôn ngữ" }),
    A2: page.getByRole("radiogroup", { name: "Chủ đề" }),
    A3: text(page, "Cỡ giao diện"),
    A4: text(page, "Mật độ"),
    // the way back to the app, in the header of every section
    S3: button(page, "Quay lại"),
  });
});

test("settings.terminal", async ({ page }) => {
  await settings(page, "Terminal");
  await saveFrame(page, "settings.terminal", {
    B1: page.getByLabel("Cỡ chữ").first(),
    B2: page.getByLabel("Font").first(),
  });
});

test("settings.notifications", async ({ page }) => {
  await settings(page, "Thông báo");
  await saveFrame(page, "settings.notifications", {
    C1: page.locator("#set-notify-done"),
    C2: page.locator("#set-notify-waiting"),
    C3: text(page, "Thử thông báo"),
  });
});

test("settings.shortcuts", async ({ page }) => {
  await settings(page, "Phím tắt");
  await saveFrame(page, "settings.shortcuts", { D1: page.getByRole("heading", { name: "Phím tắt" }) });
});

test("settings.agent", async ({ page }) => {
  await settings(page, "Agent");
  await saveFrame(page, "settings.agent", {
    E1: button(page, "Dò lại"),
    E2: text(page, "Tham số mặc định"),
    E3: text(page, "Biến môi trường"),
    E4: text(page, "Ngưỡng agent chạy cùng lúc"),
    E5: text(page, "Fullscreen cho tab Claude"),
  });
});

test("settings.agent.dirty", async ({ page }) => {
  await settings(page, "Agent");
  await page.locator("#set-args").fill("--model claude-haiku-5-5");
  await saveFrame(page, "settings.agent.dirty", { S1: button(page, "Lưu"), S2: button(page, "Bỏ thay đổi") });
});

test("settings.accounts", async ({ page }) => {
  await settings(page, "Tài khoản");
  await saveFrame(page, "settings.accounts", {
    F1: button(page, "Thêm tài khoản"),
    F2: text(page, "Tài khoản tìm thấy"),
    F3: button(page, "Nhập vào ikeTerm"),
    F4: button(page, /^Dùng /),
  });
});

test("settings.worktree", async ({ page }) => {
  await settings(page, "Worktree");
  await saveFrame(page, "settings.worktree", {
    G1: text(page, "Tự đổi tên nhánh theo việc"),
    G2: text(page, "Giữ primary cập nhật"),
    G3: button(page, "Chọn thư mục…"),
    G4: text(page, "Lệnh chạy sau khi tạo worktree"),
    G5: text(page, "Lệnh của bảng so sánh"),
  });
});

test("settings.presets", async ({ page }) => {
  await settings(page, "Preset");
  await saveFrame(page, "settings.presets", {
    H1: page.getByLabel("Tên preset 1"),
    H2: button(page, "Thêm preset"),
    H3: page.getByLabel("Lệnh preset 2"),
    H4: button(page, "Xóa preset 2"),
    H5: button(page, "Đưa preset 2 lên"),
  });
});

test("settings.snippets", async ({ page }) => {
  await settings(page, "Prompt đã lưu");
  await saveFrame(page, "settings.snippets", {
    I1: page.getByLabel("Tên snippet 1"),
    I2: button(page, "Thêm prompt"),
    I3: page.getByLabel("Nội dung prompt 2"),
    I4: button(page, "Xóa snippet 2"),
    I5: button(page, "Đưa snippet 2 lên"),
  });
});

test("settings.usage", async ({ page }) => {
  await settings(page, "Usage");
  await saveFrame(page, "settings.usage", {
    K1: button(page, "7 ngày"),
    K2: text(page, "Theo worktree"),
    K3: text(page, "Theo session"),
    K4: text(page, "Theo model"),
  });
});

test("settings.about", async ({ page }) => {
  await settings(page, "Giới thiệu");
  await saveFrame(page, "settings.about", {
    J1: text(page, /Phiên bản/),
    J2: text(page, /config\.json/),
  });
});

test("settings.search", async ({ page }) => {
  await settings(page);
  await page.getByLabel("Tìm cài đặt").fill("preset");
  await page.waitForTimeout(400);
  await saveFrame(page, "settings.search", { S4: page.getByLabel("Tìm cài đặt") });
});

test("settings.update", async ({ page }) => {
  await boot(page, { update: { version: "0.0.16", body: "Fixes and polish." } });
  await saveFrame(page, "settings.update", { L2: button(page, /Cập nhật/) });
});

/** A Claude tab and its Quick Actions panel (the panel needs one). */
async function quick(page: Page) {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "s1", name: null } } } as any);
  await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("button", { name: "Thao tác nhanh" }).click();
  const panel = page.getByRole("complementary", { name: "Thao tác nhanh" });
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
  await panel.getByRole("button", { name: "Sửa", exact: true }).click();
  await page.waitForTimeout(300);
  await saveFrame(page, "settings.quick-actions.edit", {
    M2: panel.getByRole("button", { name: /^Sửa / }),
    M3: panel.getByRole("button", { name: /^Xoá / }),
    // a row is dragged by itself while the panel is in edit mode
    M4: panel.locator('[draggable="true"]'),
  });
});

test("settings.quick-actions.add", async ({ page }) => {
  const panel = await quick(page);
  await panel.getByRole("button", { name: "Thêm thao tác" }).click();
  await saveFrame(page, "settings.quick-actions.add", { M1: panel.getByRole("form", { name: "Thêm thao tác" }) });
});
