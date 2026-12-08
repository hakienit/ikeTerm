import { expect, test, type Page } from "@playwright/test";
import { saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";
import { NAMES, agents, card, ciMonitor, scene } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's flow of one session and its conversation (flows F1–F10, C1–C5 of docs/agents-view.html).
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-flow --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);
const back = (page: Page) => page.getByRole("button", { name: t("Tổng quan") });
const details = (page: Page) => page.getByRole("complementary", { name: t("Chi tiết") });

/** The flow of the session that runs the ticket-delivery Workflow (it waits for the user, so through its question pane). */
async function workflowFlow(page: Page) {
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.wait)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  const pane = page.getByRole("complementary", { name: new RegExp(`^${t("Câu hỏi của {title}", { title: "" })}`) });
  if (await pane.count()) await pane.getByRole("button", { name: t("Xem flow") }).click();
  await expect(page.getByRole("group", { name: t("Luồng") })).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await rest(page);
}

test("agents.flow.workflow", async ({ page }) => {
  await workflowFlow(page);
  await saveFrame(page, "agents.flow.workflow", {
    F1: back(page),
    F2: page.getByRole("group", { name: t("Luồng") }),
    F3: page
      .locator("section[aria-label]")
      .filter({ has: page.locator("h3") })
      .filter({ hasText: "Verify" }),
    F6: page.getByText(t("chuyển kết quả")),
  });
});

test("agents.flow.card", async ({ page }) => {
  await workflowFlow(page);
  await page.getByTestId("flow-card").first().click();
  await expect(details(page)).toBeVisible();
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.flow.card", { F5: details(page) });
});

test("agents.flow.header", async ({ page }) => {
  // the session sits in a worktree of its own, with a prompt queued
  await scene(page, {
    jobs: null,
    worktrees: [
      { path: "/r/app", branch: "main", isMain: true },
      { path: "/w/app/fix-ui", branch: "feat/login", isMain: false },
    ],
    agents: {
      4000: { status: "waiting", waitingFor: "Permission to run pnpm test:e2e", sessionId: "a", name: NAMES.wait },
      4001: { status: "busy", sessionId: "b", name: NAMES.busy },
      4002: { status: "shell", sessionId: "c", name: NAMES.shell },
      4003: { status: "idle", sessionId: "d", name: NAMES.idle },
      4004: { status: "busy", sessionId: "e", name: "Fix login form" },
    },
  } as Fake);
  await page.getByRole("button", { name: "feat/login", exact: true }).click();
  await page.getByRole("button", { name: t("Gửi prompt tới nhiều agent") }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Prompt" }).fill("Run the whole test suite again");
  for (const c of await dialog.getByRole("checkbox").all()) if (await c.isChecked()) await c.uncheck();
  await dialog.getByRole("checkbox", { name: /Fix login form/ }).check();
  await dialog.getByRole("button", { name: /^Send to 1 agent/ }).click();
  await agents(page);
  await card(page, "Fix login form")
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  const head = back(page).locator("..");
  await expect(head).toContainText(t("1 prompt chờ"), { timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.flow.header", { F1: head.getByText("feat/login") });
});

test("agents.flow.prompts", async ({ page }) => {
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  const first = page.getByTestId("flow-card").first();
  await expect(first).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.flow.prompts", { F4: first });
});

// saving a frame rewrites an .html file under the Vite root, which reloads the page: one frame per test
async function heldLink(page: Page) {
  await scene(page, { monitorsJson: ciMonitor(), jobs: null } as Fake);
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: /CI develop/ })
    .click();
  await expect(details(page)).toContainText("Pipeline 12 failed", { timeout: 8000 });
  await page.waitForTimeout(600);
  await rest(page);
}

test("agents.flow.held", async ({ page }) => {
  await heldLink(page);
  await saveFrame(page, "agents.flow.held", { F8: details(page).getByText("Pipeline 12 failed") });
});

test("agents.flow.links", async ({ page }) => {
  await heldLink(page);
  // the Links strip and the buttons are on the flow screen with the drawer open
  await saveFrame(page, "agents.flow.links", {
    F7: page.getByRole("img", { name: new RegExp(`^${t("Liên kết vào và ra của {title}", { title: "" })}`) }),
    F9: page.getByRole("button", { name: t("Monitor cho session này") }),
    F10: back(page),
  });
});

test("agents.conversation.chat", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  await page.getByRole("button", { name: t("Hội thoại") }).click();
  await expect(details(page)).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await rest(page);
  const log = page.getByRole("log", { name: t("Hội thoại") });
  await saveFrame(page, "agents.conversation.chat", {
    C1: page.getByRole("group", { name: t("Cách xem hội thoại") }),
    C2: page.getByRole("textbox", { name: new RegExp(`^${t("Nhắn cho {title}", { title: "" })}`) }),
    C4: log.getByText(/reads the date as UTC/),
  });
});

test("agents.conversation.cli", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  await page.getByRole("button", { name: t("Hội thoại") }).click();
  await page
    .getByRole("group", { name: t("Cách xem hội thoại") })
    .getByRole("button", { name: "CLI" })
    .click();
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.conversation.cli", { C5: page.getByLabel(t("Terminal của phiên")) });
});

test("agents.conversation.image", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  await page.getByRole("button", { name: t("Hội thoại") }).click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await details(page).locator("input[type=file]").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: png });
  const pic = page.getByRole("img", { name: t("Ảnh đính kèm {n}", { n: 1 }) });
  await expect(pic).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.conversation.image", {
    C3: page.getByRole("button", { name: t("Đính kèm ảnh") }),
  });
});
