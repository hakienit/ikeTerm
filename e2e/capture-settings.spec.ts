import { expect, test } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, installTauri } from "./mock";

/**
 * Not a test: it writes the screenshots in `docs/assets/settings/` that `docs/settings.html` shows.
 * Run: `CAPTURE=1 npx playwright test capture-settings`. Before: SUF=-before OUT=<this repo>/docs/assets/settings.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/settings");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1.5 });
const OUT = process.env.OUT ?? "docs/assets/settings";
const SUF = process.env.SUF ?? "";

test("m quick action scope", async ({ page }) => {
  await installTauri(page, { agents: { 4000: { status: "idle", sessionId: "s1", name: null } } } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.keyboard.press(`${isMacRun ? "Meta" : "Control"}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("button", { name: "Thao tác nhanh" }).click();
  const panel = page.getByRole("complementary", { name: "Thao tác nhanh" });
  await panel.getByRole("button", { name: "Thêm thao tác" }).click();
  const form = panel.getByRole("form", { name: "Thêm thao tác" });
  const only = form.getByRole("radio", { name: /^Chỉ repo/ });
  await only.click();
  await page.waitForTimeout(500);
  const b = (await only.boundingBox())!;
  await page.screenshot({ path: `${OUT}/01-m-scope${SUF}.png`, clip: { x: b.x - 40, y: b.y - 90, width: 420, height: 150 } });
});

test("p preview tab names", async ({ page }) => {
  const tabs = ["/r/app/docs/plans/2026-11-27-source-control.html", "/r/app/docs/agents-view.html"].map((path, i) => ({ id: `p${i}`, path, line: null }));
  await page.addInitScript(
    (saved) => {
      localStorage.setItem("iketerm.previewTabs", saved);
      localStorage.setItem("iketerm.previewOpen", "1");
    },
    JSON.stringify({ tabs, active: "p1" }),
  );
  await installTauri(page, {} as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  const pane = page.getByRole("complementary", { name: "ikePreview" });
  await page.waitForTimeout(600);
  const b = (await pane.boundingBox())!;
  await page.screenshot({ path: `${OUT}/02-p-tabs${SUF}.png`, clip: { x: b.x, y: b.y, width: Math.min(b.width, 560), height: 110 } });
});
