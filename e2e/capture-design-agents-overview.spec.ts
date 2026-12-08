import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, type Fake } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the Agents module (docs/design/manifest.js).
 * Assignment: B (B1-B15), F (F1-F10), C (C1-C5), J (J1-J8), W (W1-W6).
 * Run: `CAPTURE=1 npx playwright test capture-design-agents-overview --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const mod = process.platform === "darwin" ? "Meta" : "Control";
const column = (page: Page, name: string) => page.locator("main").getByRole("region", { name, exact: true });

async function openClaudeTab(page: Page) {
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
}

test("agents.overview.board", async ({ page }) => {
  const fake = {
    agents: {
      4000: { status: "busy", sessionId: "s_busy", name: null },
      4001: { status: "waiting", waitingFor: "permission prompt", sessionId: "s_wait", name: null },
      4002: { status: "idle", sessionId: "s_idle", name: null },
    },
    worktreeStatus: { "/r/app": { changed: 2, ahead: 1, behind: 0 } },
    background: [{ sessionId: "bg_probe", id: "75d84dc0", pid: null, cwd: "/r/app", name: "probe", status: "busy" }],
    shellInfo: { 4000: { cwd: "/r/app", command: "npm run dev" } },
    tabUsage: { 4000: { cpu: 12.4, rssKb: 348160 } },
  } as any;

  await bootApp(page, fake);
  await openClaudeTab(page);
  await openClaudeTab(page);
  await openClaudeTab(page);

  // Open Agents view
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem") })
    .getByRole("button", { name: /^Board/ })
    .click();

  const needYou = column(page, t("Cần bạn"));
  const busy = column(page, t("Đang chạy"));
  const review = column(page, t("Chờ review"));

  await expect(needYou.getByTestId("agent-card")).toBeVisible({ timeout: 8000 });

  // Capture the board
  await saveFrame(page, "agents.overview.board", {
    B4: needYou.getByTestId("agent-card").first(),
    B5: busy.getByTestId("agent-card").first(),
  });
});

test("agents.overview.empty", async ({ page }) => {
  await bootApp(page);

  // Open Agents view on empty app
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();

  const empty = page.locator("main").getByText(t("Chưa có agent nào"));
  await expect(empty).toBeVisible();

  await saveFrame(page, "agents.overview.empty", {
    B15: empty,
  });
});

test("agents.overview.list", async ({ page }) => {
  const fake = {
    agents: {
      4000: { status: "idle", sessionId: "s1", name: null },
      4001: { status: "busy", sessionId: "s2", name: null },
    },
  } as any;

  await bootApp(page, fake);
  await openClaudeTab(page);
  await openClaudeTab(page);

  // Open Agents view and switch to List
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem") })
    .getByRole("button", { name: t("Danh sách") })
    .click();

  const row = page.getByTestId("agent-row").first();
  await expect(row).toBeVisible({ timeout: 8000 });

  await saveFrame(page, "agents.overview.list", {
    B6: row,
  });
});
