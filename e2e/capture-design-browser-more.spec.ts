import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import { callsTo, emit, installTauri, setFake } from "./mock";

/**
 * Not a test: IKE-238. More frames of the Browser module (docs/design/manifest.js): a page followed by the address bar, a tooltip,
 * the crash note cleared, a file opened from a terminal, and a folder reveal on Windows/Linux. Mock data only.
 * Run: `CAPTURE=1 npx playwright test capture-design-browser-more --workers=1 --timeout=25000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const br = (page: Page) => page.getByRole("complementary", { name: "Browser" });
const preview = (page: Page) => page.getByRole("complementary", { name: "ikePreview" });
const open = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
  });
const dev = { agents: { 9000: { status: "busy", sessionId: "s1", name: null } }, shellInfo: { 9000: { cwd: "/r/app", command: "npm run dev" } } } as any;

test("browser.spa-url", async ({ page }) => {
  await open(page);
  await bootApp(page, dev);
  const panel = br(page);
  await panel.getByRole("button", { name: /:5173/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fake.calls.filter((c: any) => c.cmd === "browser_show").length)).toBeGreaterThan(0);
  const id = await page.evaluate(() => (window as any).__fake.calls.filter((c: any) => c.cmd === "browser_show").at(-1).args.id);
  await setFake(page, { browserUrls: { [id]: "http://localhost:5173/settings" } });
  const address = panel.getByRole("textbox", { name: t("Địa chỉ") });
  await expect(address).toHaveValue("http://localhost:5173/settings");
  await emit(page, "browser-title", [id, "My App"]);
  await expect(panel.getByRole("tab", { name: "My App" })).toBeVisible();
  await saveFrame(page, "browser.spa-url", { B5: address, C4: panel.getByRole("tab", { name: "My App" }) });
});

test("browser.crash-cleared", async ({ page }) => {
  await installTauri(page, { browserCrash: ["t1", "http://localhost:5199/"] });
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "http://localhost:5199/", title: "" }], active: "t1" }));
  });
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await page.goto("/");
  const panel = br(page);
  await expect(panel.getByRole("alert")).toContainText("localhost:5199");
  const address = panel.getByRole("textbox", { name: t("Địa chỉ") });
  await address.fill("http://localhost:5199/");
  await address.press("Enter");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await saveFrame(page, "browser.crash-cleared", { E3: address });
});

test("browser.preview-from-terminal", async ({ page }) => {
  await bootApp(page);
  const id = (await callsTo(page, "pty_spawn"))[0].args.id;
  await emit(page, `pty-data:${id}`, "docs/flow.md src/app.ts:12\r\n");
  const screen = page.locator(".xterm-screen");
  const charW = await page.evaluate(() => {
    const el = document.querySelector(".xterm-char-measure-element") as HTMLElement | null;
    return el ? el.getBoundingClientRect().width / Math.max(1, el.textContent!.length) : 7.2;
  });
  const menu = page.getByRole("menu");
  await expect(async () => {
    await screen.hover({ position: { x: 4 * charW, y: 20 } });
    await screen.hover({ position: { x: 4 * charW, y: 8 } });
    await screen.click({ position: { x: 4 * charW, y: 8 } });
    await expect(menu.getByRole("menuitem").first()).toHaveText(/Show in ikePreview/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.waitForTimeout(300);
  await saveFrame(page, "browser.preview-from-terminal", {
    F1: screen,
    F2: menu.getByRole("menuitem", { name: /Show in ikePreview/ }),
  });
});

test("browser.preview-reveal-folder", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "Win32" });
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const reveal = preview(page).getByRole("button", { name: t("Hiện trong thư mục") });
  await expect(reveal).toBeVisible();
  await saveFrame(page, "browser.preview-reveal-folder", { M4: reveal });
});

test("browser.preview-line", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/app.ts", line: 12 }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.locator("[data-line='12']")).toBeVisible();
  await p.getByRole("button", { name: t("Mở bằng…") }).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "browser.preview-line", { M2: page.locator("[data-line='12']"), M1: page.getByRole("menuitem").first() });
});
