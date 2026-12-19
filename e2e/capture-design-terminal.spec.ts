import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, setFake } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";
import * as fx from "./fixtures/terminal-images";
import { hookReady, paste, spawnedId } from "./terminal-images-helpers";

/**
 * Not a test: IKE-238. Saves the frames of the Terminal module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-terminal --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const mod = "Meta";
const panes = (page: Page) => page.locator("main section:visible");
const header = (page: Page) => page.locator("main section:visible [data-pane-header]");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

const BUSY = {
  agents: { 9000: { status: "busy", sessionId: "s1", name: null } },
  shellInfo: { 9000: { cwd: "/r/app", command: "npm run dev" } },
  tabUsage: { 9000: { cpu: 12.4, rssKb: 348160 } },
} as any;
const aside = (page: Page) => page.locator("aside");

test("terminal.shell", async ({ page }) => {
  await bootApp(page);
  await expect(header(page)).toHaveCount(1);
  await saveFrame(page, "terminal.shell", {
    A3: aside(page).getByText("Shell", { exact: true }),
    G1: aside(page).getByText("app", { exact: true }),
    G2: button(page, "Collapse app"),
    G6: aside(page).getByText("t1", { exact: true }),
    D1: header(page).getByLabel("Split right"),
    D2: header(page).getByLabel("Split down"),
    G7: button(page, "Customize the sidebar"),
  });
});

test("terminal.new-tab", async ({ page }) => {
  await bootApp(page);
  await page.keyboard.press(`${mod}+t`);
  await expect(page.getByRole("option", { name: "Claude" }).first()).toBeVisible();
  await saveFrame(page, "terminal.new-tab", {
    A1: page.getByRole("option", { name: "Shell" }).first(),
    A2: page.getByRole("option", { name: "Claude" }).first(),
  });
});

test("terminal.sidebar-options", async ({ page }) => {
  await bootApp(page);
  await button(page, "Customize the sidebar").click();
  await saveFrame(page, "terminal.sidebar-options", { G7: page.getByText("Sort worktrees") });
});

test("terminal.repo-menu", async ({ page }) => {
  await bootApp(page);
  await aside(page).getByText("app", { exact: true }).first().hover();
  await button(page, "Options for repo app").click({ force: true });
  await saveFrame(page, "terminal.repo-menu", { G4: page.getByText("Remove from sidebar") });
});

test("terminal.worktree-menu", async ({ page }) => {
  await bootApp(page);
  await aside(page).getByText("main", { exact: true }).click({ button: "right" });
  await saveFrame(page, "terminal.worktree-menu", {
    G3: page.getByText("Primary", { exact: true }),
    G5: page.getByText(/^Delete worktree/),
  });
});

test("terminal.sessions", async ({ page }) => {
  await bootApp(page, {
    pastSessions: [
      { sessionId: "p1", title: "Fix the login redirect", modified: Date.now() - 3600_000 },
      { sessionId: "p2", title: "Add the export button", modified: Date.now() - 86400_000 * 3 },
    ],
  } as any);
  await aside(page).getByText("main", { exact: true }).first().click();
  await button(page, "Repo sessions").click();
  await expect(page.getByRole("dialog")).toContainText("Fix the login redirect");
  await page.getByText("Fix the login redirect").first().click();
  await saveFrame(page, "terminal.sessions", {
    A4: page.getByText("Fix the login redirect"),
    F1: button(page, "All folders"),
    F2: page.getByText("Add the export button"),
    F3: button(page, "This repo"),
    F4: button(page, "This branch"),
    F5: page.getByRole("dialog").getByRole("textbox"),
    F6: button(page, /^Delete session/),
  });
});

test("terminal.background", async ({ page }) => {
  await bootApp(page, { background: [{ sessionId: "bg1", id: "75d84dc0", pid: null, cwd: "/r/app", name: "probe", status: "busy" }] } as any);
  await button(page, /Background work/).click();
  await expect(page.getByText("probe").first()).toBeVisible();
  await saveFrame(page, "terminal.background", { A5: page.getByText("probe").first() });
});

test("terminal.close-busy", async ({ page }) => {
  await bootApp(page, BUSY);
  await expect(header(page)).toContainText("npm run dev");
  await page.keyboard.press(`${mod}+w`);
  await expect(page.locator("[data-confirm]")).toBeVisible();
  await saveFrame(page, "terminal.close-busy", { B1: page.locator("[data-confirm]"), B2: page.locator("[data-confirm]").getByText(/npm run dev/) });
});

test("terminal.exited", async ({ page }) => {
  await bootApp(page);
  const id = (await callsTo(page, "pty_spawn"))[0].args.id;
  await emit(page, `pty-exit:${id}`);
  await expect(aside(page).getByText("exited")).toBeVisible();
  await saveFrame(page, "terminal.exited", { B4: aside(page).getByText("exited"), B5: button(page, "Reopen") });
});

test("terminal.rename", async ({ page }) => {
  await bootApp(page);
  await panes(page).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename tab" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await saveFrame(page, "terminal.rename", { C1: page.getByLabel("Tab name") });
});

test("terminal.pane-menu", async ({ page }) => {
  await bootApp(page);
  await panes(page).first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Rename tab" })).toBeVisible();
  await saveFrame(page, "terminal.pane-menu", {
    D3: page.getByRole("menuitem", { name: t("Chia pane với {name}", { name: "Claude" }) }),
    D4: page.getByRole("menuitem", { name: "Split down" }),
    E3: page.getByRole("menuitem", { name: "Close pane" }),
    I2: page.getByRole("menuitem", { name: /Mute notifications/ }),
    I5: page.getByRole("menuitem", { name: "Grid view" }),
  });
});

test("terminal.split", async ({ page }) => {
  await bootApp(page, BUSY);
  await page.keyboard.press(`${mod}+d`);
  await page.keyboard.press(`${mod}+e`);
  await expect(panes(page)).toHaveCount(3);
  await header(page).first().hover();
  await saveFrame(page, "terminal.split", {
    D6: page.getByRole("separator", { name: t("Đổi độ rộng pane") }),
  });
});

test("terminal.drop-zone", async ({ page }) => {
  await bootApp(page);
  await page.keyboard.press(`${mod}+d`);
  const h = (await header(page).nth(1).boundingBox())!;
  const a = (await panes(page).nth(0).boundingBox())!;
  await page.mouse.move(h.x + 40, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 12, a.y + a.height / 2, { steps: 8 });
  await expect(panes(page).nth(0).locator("[data-drop-zone=left]")).toBeVisible();
  await saveFrame(page, "terminal.drop-zone", {
    E1: panes(page).nth(0).locator("[data-drop-zone]"),
    E2: panes(page).nth(0).locator("[data-drop-zone=left]"),
  });
  await page.mouse.up();
});

test("terminal.split-limit", async ({ page }) => {
  await bootApp(page);
  for (let i = 0; i < 17; i++) await page.keyboard.press(`${mod}+d`);
  await expect(panes(page)).toHaveCount(16);
  await saveFrame(page, "terminal.split-limit", { D5: page.getByText(/16/).first() });
});

test("terminal.jump", async ({ page }) => {
  await bootApp(page);
  await page.keyboard.press(`${mod}+j`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await saveFrame(page, "terminal.jump", { H4: page.getByRole("dialog") });
});

test("terminal.search", async ({ page }) => {
  await bootApp(page);
  await page.keyboard.press(`${mod}+f`);
  await expect(page.getByLabel("Search scrollback")).toBeFocused();
  await saveFrame(page, "terminal.search", { H5: page.getByLabel("Search scrollback") });
});

test("terminal.claude", async ({ page }) => {
  await bootApp(page, { agents: { 4000: { status: "busy", sessionId: "s1", name: null } }, tabUsage: { 4000: { cpu: 12.4, rssKb: 348160 } } } as any);
  await page.evaluate(() => ((window as any).__fake.state.digest = { s1: { model: "claude-opus-5-5", effort: "high", contextUsed: 84_000, messages: [] } }));
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  // the dialog is gone, not fading
  await expect(page.getByRole("option", { name: "Claude" })).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.locator("[data-context-bar]").getByText("Context 84k/200k tokens · 42%")).toBeVisible({ timeout: 15000 });
  await saveFrame(page, "terminal.claude", {
    I1: header(page).getByLabel(/^Stop .* in pane$/),
    I3: page.locator("[data-context-bar]"),
    I4: header(page).getByText(/12% · 340 MB/),
  });
});

// IKE-343: the pictures of a pane. They are pasted, as the owner does, so every frame has page elements only (a picture a program draws
// is inside the terminal canvas: J1 and the rest have no frame). The canvases of the strip and of the larger view are kept as images.
const READY = 15_000;
const tile = (page: Page, id: string, n?: number) =>
  page.locator(`[data-pane="${id}"]`).getByRole("button", { name: n ? t("Mở ảnh đã dán {n}", { n }) : new RegExp(`^${t("Mở ảnh đã dán {n}", { n: "" })}`) });
async function pasted(page: Page, id: string, file: Buffer, count: number) {
  await paste(page, id, file);
  await expect(tile(page, id)).toHaveCount(count, { timeout: READY });
}
async function bootPictures(page: Page) {
  await bootApp(page);
  await hookReady(page);
  const id = await spawnedId(page);
  await expect(page.locator(`[data-pane="${id}"]`)).toBeVisible();
  return id;
}

test("terminal.picture-view", async ({ page }) => {
  const id = await bootPictures(page);
  await pasted(page, id, fx.png(640, 360, fx.BLUE), 1);
  await pasted(page, id, fx.png(360, 360, fx.GREEN), 2);
  await tile(page, id).first().click();
  const view = page.getByRole("dialog", { name: t("Ảnh") });
  await expect(view).toBeVisible({ timeout: READY });
  // the picture is on the canvas before the frame is taken
  await expect
    .poll(
      () =>
        view.getByRole("img", { name: t("Ảnh") }).evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(c.width / 2, c.height / 2, 1, 1).data[3]),
      { timeout: READY },
    )
    .toBe(255);
  await view.getByRole("button", { name: t("Chép ảnh") }).click();
  await expect(view.getByRole("status")).toContainText(t("Đã chép ảnh."));
  await saveFrame(page, "terminal.picture-view", { J2: view.getByRole("button", { name: t("Lưu ảnh…") }) });
});

test("terminal.pasted-pictures", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1800, height: 1100 });
  const id = await bootPictures(page);
  // three 5.76 Mpx pictures are over the terminal's 64 MiB: the oldest is dropped, its tile and the notice stay
  const big = [fx.RED, fx.GREEN, fx.BLUE];
  for (const color of big) {
    const file = fx.png(2400, 2400, color);
    await paste(page, id, file);
    await expect
      .poll(() => page.evaluate((t) => (window as any).__ikeTermImages.held(t).map((h: { sha256: string }) => h.sha256), id), { timeout: READY })
      .toContain(fx.sha256(file));
  }
  const pane = page.locator(`[data-pane="${id}"]`);
  const dropped = pane.getByRole("img", { name: t("Ảnh đã bỏ để giữ bộ nhớ") });
  await expect(dropped).toHaveCount(1, { timeout: READY });
  await pasted(page, id, fx.png(90, 160, fx.colorOf(7)), 3);
  await expect(pane.getByText(t(fx.LINE.evicted), { exact: true })).toBeVisible();
  await saveFrame(page, "terminal.pasted-pictures", { J3: tile(page, id).first() });
});

void setFake;
