import { expect, test, type Page } from "@playwright/test";
import { saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";
import { FAKE, ISSUE, scene, view } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's Task pane: tickets and the task board (flows T1–T12 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-work --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);
const layout = (page: Page) => page.getByRole("group", { name: t("Cách xem việc") });

/** The Task pane with its tickets read. `extra` changes the fake Rust side (the default scene has an ikeTerm job). */
async function tasks(page: Page, extra: Fake = {}) {
  await scene(page, extra);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await view(page, "Việc").click();
  await expect(page.locator("main")).toContainText(ISSUE, { timeout: 8000 });
  await page.waitForTimeout(600);
  await rest(page);
}

test("agents.tasks.list", async ({ page }) => {
  await tasks(page, { jobs: null });
  await page.getByText(ISSUE).first().click();
  const detail = page.getByRole("region", { name: t("Chi tiết việc") });
  await expect(detail).toContainText("Steps: upload a 2 GB file.");
  await rest(page);
  await saveFrame(page, "agents.tasks.list", {
    T1: layout(page).getByRole("button", { name: "List", exact: true }),
    T2: page.getByRole("textbox", { name: t("Tìm việc") }),
    T3: page.getByRole("button", { name: t("Tải lại") }),
    T4: detail,
    T5: page.getByRole("button", { name: t("Giao cho agent…") }),
  });
});

test("agents.tasks.give", async ({ page }) => {
  await tasks(page, { jobs: null });
  await page.getByText(ISSUE).first().click();
  await page.getByRole("button", { name: t("Giao cho agent…") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Ticket")).toHaveValue("#12");
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.tasks.give", { T5: dialog.getByLabel("Ticket") });
});

test("agents.tasks.board", async ({ page }) => {
  // a session in a worktree of its own, linked to no ticket
  await tasks(page, {
    jobs: null,
    worktrees: [
      { path: "/r/app", branch: "main", isMain: true },
      { path: "/w/app/fix-ui", branch: "feat/login", isMain: false },
    ],
    agents: { ...FAKE.agents, 4004: { status: "busy", sessionId: "e", name: "Fix login form" } },
  });
  await page.getByRole("button", { name: "feat/login", exact: true }).click();
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await view(page, "Việc").click();
  await layout(page)
    .getByRole("button", { name: t("Bảng") })
    .click();
  const board = page.getByRole("region", { name: t("Bảng việc") });
  await expect(board).toBeVisible();
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.tasks.board", {
    T7: board,
    T8: page.getByRole("region", { name: t("Phiên chưa gắn việc") }).getByText("Fix login form"),
    T10: page.getByRole("button", { name: t("Cột…") }),
  });
});

test("agents.tasks.columns", async ({ page }) => {
  await tasks(page, { jobs: null });
  await layout(page)
    .getByRole("button", { name: t("Bảng") })
    .click();
  await page.getByRole("button", { name: t("Cột…") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.tasks.columns", {
    T10: dialog.getByRole("heading"),
    T11: dialog.getByText(t("Việc xử lý khi thả thẻ vào")).first(),
    T12: dialog.getByLabel(t("Đặt trạng thái")).first(),
  });
});

// T9: a card dragged from To do into In progress
test("agents.tasks.drop", async ({ page }) => {
  await tasks(page, { jobs: null });
  await layout(page)
    .getByRole("button", { name: t("Bảng") })
    .click();
  const todo = page.getByRole("region", { name: "To do", exact: true });
  const doing = page.getByRole("region", { name: "In progress", exact: true });
  const ticket = todo.getByRole("button", { name: new RegExp(ISSUE) });
  await ticket.dragTo(doing);
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.tasks.drop", { T9: doing.getByText(ISSUE) });
});

// T6: an issue Monitor's event holds a "Give to an agent…" button
test("agents.tasks.monitor-issue", async ({ page }) => {
  const at = Date.now() - 60_000;
  const monitor = {
    id: "m2",
    name: "Issues of app",
    repo: "/r/app",
    kind: "issue",
    tool: "github",
    params: { events: "new" },
    everySec: 300,
    on: true,
    target: { sessionId: "b", name: "Fix date filter" },
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  const line = { text: `#12 ${ISSUE}`, item: { id: "12", title: ISSUE }, url: "https://github.com/o/r/issues/12" };
  const monitorsJson = JSON.stringify({
    monitors: [monitor],
    snapshots: { m2: {} },
    lastRun: { m2: Date.now() },
    errors: {},
    events: [{ id: "e1", monitorId: "m2", at, text: line.text, status: "held", lines: [line] }],
    inbox: [{ id: "i1", monitorId: "m2", at, lines: [line], prompt: "New issue #12" }],
  });
  await scene(page, { jobs: null, monitorsJson } as Fake);
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await panel.getByRole("tab", { name: t("Hộp thư") }).click();
  const give = panel.getByRole("button", { name: t("Giao cho agent…") });
  await expect(give).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.tasks.monitor-issue", { T6: give });
});
