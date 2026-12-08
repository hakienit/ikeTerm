import { expect, test } from "@playwright/test";
import { callsTo, installTauri } from "./mock";
import { english, saveFrame } from "./design-frame";
import { en } from "../src/lib/en";

/** The English of a Vietnamese label: the frames are in English. */
const t = (vi: string) => en[vi] ?? vi;

/**
 * Not a test: IKE-238. Saves the frames of the Agents module (docs/design/manifest.js) from mock data only.
 * Run: `CAPTURE=1 npx playwright test capture-design-agents --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

test("agents.notes", async ({ page }) => {
  await english(page);
  await installTauri(page, {
    notes: [{ id: "nt-1", repo: "/r/app", text: "Use pnpm, not npm", source: "desktop", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z" }],
  } as any);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "notes"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await saveFrame(page, "agents.notes", { L6: page.getByTestId("notes-count") });
});
