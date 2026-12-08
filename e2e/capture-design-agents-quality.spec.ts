import { expect, test, type Page } from "@playwright/test";
import { saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";
import { NAMES, monthOfJobs, scene, view } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's Quality view and a job's trace (flows Q1–Q10 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-quality --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);

async function quality(page: Page, extra: Fake = {}) {
  await scene(page, { jobs: JSON.stringify(monthOfJobs()), ...extra });
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await view(page, "Chất lượng").click();
  await expect(page.locator('[data-kpi="counts"]')).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await rest(page);
}

test("agents.quality.overview", async ({ page }) => {
  await quality(page);
  const recent = page.getByRole("table", { name: t("Job lỗi gần đây") });
  await saveFrame(page, "agents.quality.overview", {
    Q1: page.getByRole("group", { name: t("Cửa sổ") }).getByRole("button", { name: "30 d" }),
    Q2: page.getByRole("table", { name: t("Theo nguyên nhân") }),
    Q3: recent,
  });
});

test("agents.quality.by-repo", async ({ page }) => {
  await quality(page);
  await saveFrame(page, "agents.quality.by-repo", {
    Q1: page.getByRole("group", { name: t("Phạm vi") }).getByRole("button", { name: t("Repo này") }),
    Q2: page.getByRole("table", { name: t("Theo repo") }),
  });
});

test("agents.quality.trace", async ({ page }) => {
  await quality(page);
  const trace = page.locator('[data-job="o1"]');
  await trace.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await rest(page);
  await saveFrame(page, "agents.quality.trace", {
    Q4: trace.locator("[data-link]").filter({ hasText: "Merge request" }),
    Q5: trace.getByRole("button", { name: t("Dán…") }).first(),
    Q6: trace.getByRole("button", { name: "Pass", exact: true }),
    Q7: trace.getByRole("button", { name: t("Đóng ticket…") }),
  });
});

test("agents.quality.close-ticket", async ({ page }) => {
  await quality(page);
  const trace = page.locator('[data-job="o1"]');
  await trace.scrollIntoViewIfNeeded();
  await trace.getByRole("button", { name: t("Đóng ticket…") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.quality.close-ticket", { Q7: dialog });
});

test("agents.quality.reopened", async ({ page }) => {
  await quality(page);
  const trace = page.locator('[data-job="c1"]');
  await trace.scrollIntoViewIfNeeded();
  await trace.getByRole("button").first().click();
  await page.waitForTimeout(400);
  await rest(page);
  await saveFrame(page, "agents.quality.reopened", { Q8: trace.getByRole("button", { name: t("Ghi nhận: ticket bị mở lại") }) });
});

test("agents.quality.monitor", async ({ page }) => {
  // the repo has an issue Monitor: its runs check the trace again by themselves, so the hint to press "Check again" is gone
  const monitor = {
    id: "m2",
    name: "Issues of app",
    repo: "/r/app",
    kind: "issue",
    tool: "github",
    params: { events: "new" },
    everySec: 300,
    on: true,
    target: { sessionId: "b", name: NAMES.busy },
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  const monitorsJson = JSON.stringify({ monitors: [monitor], snapshots: { m2: {} }, lastRun: { m2: Date.now() }, errors: {}, events: [], inbox: [] });
  await quality(page, { monitorsJson } as Fake);
  const trace = page.locator('[data-job="o1"]');
  await trace.scrollIntoViewIfNeeded();
  await expect(trace.getByRole("button", { name: t("Kiểm tra lại") })).toBeVisible();
  await expect(trace.getByText(t("Repo này chưa có Monitor issue hoặc CI: trace chỉ cập nhật khi bạn bấm kiểm tra lại."))).toHaveCount(0);
  await rest(page);
  await saveFrame(page, "agents.quality.monitor", { Q9: trace.getByRole("button", { name: t("Kiểm tra lại") }) });
});

test("agents.quality.skill", async ({ page }) => {
  await scene(page, { jobs: null });
  await page.getByRole("button", { name: t("Thao tác nhanh") }).click();
  const panel = page.getByRole("complementary", { name: t("Thao tác nhanh") });
  await panel.getByRole("button", { name: t("Biến việc này thành skill…") }).click();
  const dialog = page.getByRole("dialog", { name: t("Biến việc này thành skill") });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.quality.skill", { Q10: dialog });
});
