import { expect, test } from "@playwright/test";
import { installTauri } from "./mock";

// The canvas of the app's screens (IKE-238): read only, moved around as in Figma, with a node to copy. docs/design/index.html is served
// by the dev server, as the app's Settings › Screens shows it.

test("Screens canvas: a frame is picked from the layers or the address, its node ID and link are copied, and nothing can be edited", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/design/index.html#settings.worktree");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("settings.worktree");
  await expect(inspector).toContainText("G1");
  // the frame is the app's own screen, loaded once it is near the view
  await expect(page.locator('.frame[data-id="settings.worktree"] iframe')).toBeVisible();

  await page.getByText("Accounts", { exact: true }).first().click();
  await expect(inspector).toContainText("settings.accounts");
  expect(page.url()).toContain("#settings.accounts");
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("settings.accounts");
  await page.keyboard.press("ControlOrMeta+l");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/design\/index\.html#settings\.accounts$/);
  await page.keyboard.press("ArrowRight");
  expect(page.url()).toContain("#settings.worktree");

  // a right click offers the copies; Esc leaves the frame
  await page.locator('.frame[data-id="settings.usage"] .box').click({ button: "right" });
  await expect(page.locator("#menu")).toContainText("Copy node ID");
  await page.locator("#menu").getByText("Copy node ID").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("settings.usage");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();

  // the search finds a frame by a flow it shows
  await page.getByLabel("Search screens").fill("m5");
  await expect(page.locator(".layer:visible")).toHaveCount(1);
  // a frame can be moved by nobody: dragging it pans the canvas
  const before = await page.locator('.frame[data-id="settings.usage"]').boundingBox();
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await page.mouse.move(700, 450);
  await page.mouse.up();
  const after = await page.locator('.frame[data-id="settings.usage"]').boundingBox();
  expect(after!.x - before!.x).toBe(0);
});

test("Screens canvas: the theme switch shows every frame in another theme of the app, light or dark, and the choice is kept in the address", async ({
  page,
}) => {
  await page.goto("/docs/design/index.html#settings.worktree");
  const frame = page.frameLocator('.frame[data-id="settings.worktree"] iframe');
  await expect(frame.locator("html")).toHaveClass(/dark/);
  await page.getByLabel("Theme of the frames").selectOption("paper");
  expect(page.url()).toContain("theme=paper");
  expect(page.url()).toContain("#settings.worktree");
  await expect(frame.locator("html")).not.toHaveClass(/dark/);
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "paper");
  expect(await frame.locator("html").evaluate((e) => getComputedStyle(e).getPropertyValue("--background").trim())).toBe("#f4efe6");
  // opened with the theme in the address, the frames start in it
  await page.goto("/docs/design/index.html?theme=ink#settings.worktree");
  await expect(page.getByLabel("Theme of the frames")).toHaveValue("ink");
  await expect(page.frameLocator('.frame[data-id="settings.worktree"] iframe').locator("html")).toHaveAttribute("data-theme", "ink");
});

test("Screens canvas: the coverage counts every flow, and each formal AC opens with its outcome and the frames that show it", async ({ page }) => {
  await page.goto("/docs/design/index.html");
  await expect(page.locator("#covsum")).toContainText("FRD ACs:");
  await page.locator("#covsum").click();
  await expect(page.locator("#covbody")).toContainText("Host");
  await expect(page.locator("#acsum")).toContainText("Formal ACs (28)");
  await page.locator("#acsum").click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.locator('[data-ac="SC-P4.1"]').click();
  await expect(inspector).toContainText("not built");
  await expect(inspector).toContainText("Amend last commit + sign-off options");
  // an AC points at its frames, and a frame at its ACs
  await page.locator('[data-ac="P0-AC7"]').click();
  await inspector.getByText("host.lifecycle.quit", { exact: true }).click();
  await expect(inspector).toContainText("host.lifecycle.quit");
  await inspector.getByText("P0-AC7", { exact: true }).click();
  await expect(inspector).toContainText("Acceptance criterion");
  // the search finds an AC by its outcome or id
  await page.getByLabel("Search screens").fill("p0-ac3");
  await expect(page.locator(".layer:visible")).toHaveCount(1);
});

test("Settings › Screens shows the canvas in the app, under Design system", async ({ page }) => {
  await installTauri(page, {} as any);
  await page.goto("/");
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Mục cài đặt" });
  const labels = await nav.getByRole("button").allInnerTexts();
  expect(labels.indexOf("Screens")).toBe(labels.indexOf("Design system") + 1);
  await nav.getByRole("button", { name: "Screens", exact: true }).click();
  const canvas = page.frameLocator('iframe[title="Screens"]');
  await expect(canvas.getByRole("navigation")).toContainText("settings.appearance");
});
