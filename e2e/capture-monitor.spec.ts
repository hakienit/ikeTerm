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
