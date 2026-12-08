import { expect, test, type Page } from "@playwright/test";
import { emit, callsTo, installTauri, type Fake } from "./mock";
import { saveFrame, t, english } from "./design-frame";
import { FAKE, NAMES, agents, card, ciMonitor, column, scene, view, views } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's board and list (flows B1–B15 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-board --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);

test("agents.overview.board", async ({ page }) => {
  // no ikeTerm job here: a tab running a job opens its flow, not the question pane
  await scene(page, { jobs: null });
  await agents(page);
  await page.waitForTimeout(2500); // terminal lines refresh
  await rest(page);
  const waiting = card(page, NAMES.wait);
  const running = card(page, NAMES.busy);
  const review = card(page, NAMES.idle);
  const bg = card(page, NAMES.bg);
  await saveFrame(page, "agents.overview.board", {
    B1: views(page).getByRole("button", { name: /^Board/ }),
    B2: page.getByRole("group", { name: t("Phạm vi") }).getByRole("button", { name: t("Repo này") }),
    B3: page.getByRole("checkbox", { name: t("Ẩn session rảnh quá 1 giờ") }),
    B4: column(page, "Cần bạn").getByRole("article", { name: NAMES.wait }),
    B5: waiting.getByText("Permission to run pnpm test:e2e"),
    B7: waiting.getByRole("button", { name: t("Luôn cho phép") }),
    B8: running.getByRole("button", { name: t("Dừng {title} trên bảng", { title: NAMES.busy }) }),
    B9: running.getByRole("button", { name: t("Mở {title}", { title: NAMES.busy }) }),
    B10: review.getByRole("button", { name: /uncommitted files/ }),
    B11: bg.getByRole("button", { name: /^Stop session/ }),
  });
});

test("agents.overview.exited", async ({ page }) => {
  await scene(page, { jobs: null });
  const ids = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).map((c) => c.args.id as string);
  await emit(page, `pty-exit:${ids[3]}`);
  await page.evaluate(() => ((window as any).__fake.state.worktreeStatus = { "/r/app": { changed: 0, ahead: 0, behind: 0 } }));
  await agents(page);
  const done = column(page, "Xong");
  await expect(done.getByTestId("agent-card")).toHaveCount(1, { timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.overview.exited", { B4: done.getByTestId("agent-card") });
});

test("agents.overview.list", async ({ page }) => {
  await scene(page, { jobs: null });
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await view(page, "Danh sách").click();
  const rows = page.getByTestId("agent-row");
  await expect(rows.first()).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(2500);
  await rest(page);
  await saveFrame(page, "agents.overview.list", {
    B6: rows.filter({ hasText: NAMES.wait }),
    B8: rows.filter({ hasText: NAMES.idle }).getByRole("button", { name: t("Tiếp tục {title}", { title: NAMES.idle }) }),
  });
});

test("agents.overview.empty", async ({ page }) => {
  await english(page);
  await installTauri(page, { ...FAKE, background: [] } as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  const empty = page.getByText(t("Chưa có agent nào"));
  await expect(empty).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.overview.empty", { B15: empty });
});

test("agents.overview.links", async ({ page }) => {
  await scene(page, { monitorsJson: ciMonitor(), jobs: null } as Fake);
  await agents(page);
  const chip = column(page, "Đang chạy")
    .getByRole("article", { name: NAMES.busy })
    .getByRole("button", { name: /CI develop/ });
  await expect(chip).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.overview.links", { B13: chip });
});

test("agents.overview.queued", async ({ page }) => {
  await scene(page, { jobs: null });
  await page.getByRole("button", { name: t("Gửi prompt tới nhiều agent") }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Prompt" }).fill("Run the whole test suite again");
  for (const c of await dialog.getByRole("checkbox").all()) if (await c.isChecked()) await c.uncheck();
  await dialog.getByRole("checkbox", { name: new RegExp(NAMES.busy) }).check();
  await dialog.getByRole("button", { name: /^Send to 1 agent/ }).click();
  await agents(page);
  const queued = card(page, NAMES.busy).getByText(t("1 prompt chờ"));
  await expect(queued).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.overview.queued", { B14: queued });
});

test("agents.overview.attach", async ({ page }) => {
  await scene(page, {
    jobs: null,
    background: [{ sessionId: "bg1", id: "75d84dc0", pid: 4999, cwd: "/r/app", name: NAMES.bg, status: "busy" }],
    agents: { ...FAKE.agents, 4999: { status: "idle", sessionId: "bg1", name: NAMES.bg } },
  } as Fake);
  await agents(page);
  await card(page, NAMES.bg)
    .getByRole("button", { name: t("Mở trong tab") })
    .click();
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  const attached = card(page, `↗ ${NAMES.bg}`);
  await expect(attached).toBeVisible({ timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.overview.attach", {
    B12: attached.getByRole("button", { name: new RegExp(`^${t("Tiếp tục {title}", { title: "" })}`) }),
  });
});
