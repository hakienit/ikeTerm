import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { callsTo, installTauri } from "./mock";

/**
 * Not a test: spike of IKE-238. Saves one screen state of the app, rendered from mock data only, as a standalone HTML file
 * (its DOM plus the app's compiled CSS) and as a screenshot, to compare the two.
 * Run: `CAPTURE=1 npx playwright test capture-design --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to run");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1 });
const OUT = process.env.OUT ?? "docs/design/_spike";

test("spike: Notes", async ({ page }) => {
  await installTauri(page, {
    notes: [{ id: "nt-1", repo: "/r/app", text: "Use pnpm, not npm", source: "desktop", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z" }],
  } as any);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "notes"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByTestId("notes-count")).toBeVisible();
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/notes.png` });
  const html = await page.evaluate(() => {
    const css = [...document.styleSheets]
      .map((s) => {
        try {
          return [...s.cssRules].map((r) => r.cssText).join("\n");
        } catch {
          return "";
        }
      })
      .join("\n");
    return `<!doctype html><html lang="vi" class="${document.documentElement.className}" style="${document.documentElement.getAttribute("style") ?? ""}"><head><meta charset="utf-8"><style>${css}</style></head>${document.body.outerHTML}</html>`;
  });
  // the pages sit in docs/design/<dir>/: the app's fonts are found from the repo
  writeFileSync(`${OUT}/notes.html`, html.replaceAll('url("/node_modules/', 'url("../../../node_modules/'));
});
