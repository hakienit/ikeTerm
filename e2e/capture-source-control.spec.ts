import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, installTauri, setFake } from "./mock";

/**
 * Not a test: it writes the screenshots in `docs/assets/source-control/` that `docs/source-control.html` shows.
 * Real React app, fake Rust side (`mock.ts`). Run: `CAPTURE=1 npx playwright test capture-source-control`.
 * The same shot runs on an older checkout for the "before" image: SUF=-before OUT=<this repo>/docs/assets/source-control.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/source-control");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1.5 });
const OUT = process.env.OUT ?? "docs/assets/source-control";
const SUF = process.env.SUF ?? "";
const mod = isMacRun ? "Meta" : "Control";
const BRANCHES = { current: "main", local: ["main", "side"], merging: false, upstream: "origin/main", ahead: 1, behind: 2 };

async function changes(page: Page, extra: object = {}) {
  await installTauri(page, { changes: [{ path: "src/a.ts", status: "M" }], ...extra } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await setFake(page, { branches: BRANCHES });
  await page.locator("aside").getByRole("button", { name: "app", exact: true }).click();
  await page.keyboard.press(`${mod}+Shift+g`);
  return page.getByRole("complementary", { name: "Panel thay đổi" });
}

/** Red boxes around what a flow changed; a target the older code does not draw is skipped. */
async function mark(page: Page, ...targets: ReturnType<Page["locator"]>[]) {
  for (const t of targets) {
    if (!(await t.count())) continue;
    const b = (await t.first().boundingBox())!;
    await page.evaluate((b) => {
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "fixed",
        left: `${b.x - 5}px`,
        top: `${b.y - 5}px`,
        width: `${b.width + 10}px`,
        height: `${b.height + 10}px`,
        border: "3px solid #ef4444",
        borderRadius: "10px",
        zIndex: "99999",
        pointerEvents: "none",
      });
      document.body.append(d);
    }, b);
  }
}
const shotOf = async (page: Page, panel: ReturnType<Page["locator"]>, name: string, height = 200) => {
  await page.waitForTimeout(600);
  const b = (await panel.boundingBox())!;
  await page.screenshot({ path: `${OUT}/${name}${SUF}.png`, clip: { x: b.x, y: b.y, width: b.width, height } });
};

test("b1 fetch error", async ({ page }) => {
  const panel = await changes(page, { fetchError: "Could not resolve host: github.com" });
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("img", { name: /^Fetch lỗi/ }));
  await shotOf(page, panel, "01-b1-fetch", 120);
});

test("d3 remote error", async ({ page }) => {
  const panel = await changes(page, { remoteBranchesError: "Permission denied (publickey)" });
  await page.getByRole("button", { name: /^Branch hiện tại/ }).click();
  await page.getByRole("menuitem", { name: "Branch remote" }).click();
  await page.waitForTimeout(500);
  const menu = page.getByRole("menu").last();
  await mark(page, menu);
  const b = (await menu.boundingBox())!;
  await page.screenshot({ path: `${OUT}/02-d3-remote${SUF}.png`, clip: { x: b.x - 260, y: b.y - 60, width: b.width + 300, height: b.height + 120 } });
  void panel;
});

test("c1 switch over changes", async ({ page }) => {
  await changes(page, {
    switchBlocked:
      "error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/a.ts\nPlease commit your changes or stash them before you switch branches.",
  });
  await page.getByRole("button", { name: /^Branch hiện tại/ }).click();
  await page.getByRole("menuitem", { name: "side" }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/03-c1-switch${SUF}.png`, clip: { x: 280, y: 200, width: 1080, height: 420 } });
});

test("i4 skip asks", async ({ page }) => {
  await changes(page);
  await setFake(page, { branches: { ...BRANCHES, rebasing: true } });
  await page.keyboard.press(`${mod}+Shift+g`);
  await page.keyboard.press(`${mod}+Shift+g`);
  const note = page.getByRole("status", { name: "Đang rebase" });
  await note.getByRole("button", { name: "Bỏ qua commit" }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/04-i4-skip${SUF}.png`, clip: { x: 280, y: 200, width: 1080, height: 420 } });
});
