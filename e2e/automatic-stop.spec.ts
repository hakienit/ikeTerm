import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";

// V1-7 (IKE-318), docs/v1-7-kill-switch-spec.md 3.10, AC27, AC28, AC41 (banner): the Desktop part of the kill switch, over mocked answers of
// `automatic_get`, `automatic_stop`, `automatic_rearm` (12.8), `desktop_status` and `sandbox_get`. The ids and words are the contract of 3.10.

const SINCE = "2026-12-14T10:00:00Z";
const wf = { id: "wf-a", name: "Build", description: "", stages: 1, steps: 1, builtin: false };
const key = (publicKey: string, label: string, accepted: boolean) => ({ publicKey, label, accepted, addedAt: "2026-12-07T00:00:00Z" });

const WORDS = {
  title: "Host đang dừng việc tự chạy",
  still: "Việc bạn tự bấm ở máy tính vẫn chạy",
  fetch: "lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy",
  linked: "lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại",
  void: "Quy tắc mất hiệu lực: host đã được rào, duyệt lại",
  residualEnd: "Sau khi bật rào, xem lại mọi quy tắc đang bật.",
};

const run = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  workflowId: "wf-a",
  name,
  taskId: `tk-${id}`,
  state: "cancelled",
  ticket: "",
  createdAt: "2026-12-14T09:00:00Z",
  decidedBy: "rule:hm-1",
  trace: {},
  stages: [],
  ...over,
});
const mon = (over: Record<string, unknown> = {}) => ({
  id: "hm-1",
  name: "Bugs",
  repo: "/r/app",
  on: true,
  everySec: 300,
  kind: "custom",
  tool: "shell",
  params: {},
  requests: [],
  workflow: "wf-a",
  prompt: "",
  rule: { perHour: 2 },
  ruleOn: false,
  ruleHash: null,
  lastError: null,
  ...over,
});

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [wf], wfRuns: [], ...fake } as Fake);
  await page.addInitScript(() => localStorage.getItem("iketerm.agentsLayout") ?? localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

/** Agents, then one of its views ("Quy trình" or "Task"). */
async function agents(page: Page, view: "Quy trình" | "Task") {
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: view, exact: true }).click();
  return page.getByTestId(view === "Task" ? "host-tasks" : "workflow-runs");
}
const runsView = (page: Page) => agents(page, "Quy trình");
async function monitorPanel(page: Page) {
  await page.getByRole("button", { name: "Monitor", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await expect(panel.getByTestId("host-monitor-hm-1")).toBeVisible();
  return panel;
}
async function settingsCard(page: Page) {
  await page.getByRole("button", { name: "Cài đặt" }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  await expect(settings.getByRole("switch", { name: "Sandbox" })).toBeVisible();
  return settings;
}

/** The four places the switch is drawn (3.10 piece 1): the main views, not a start dialog. */
const PLACES: { name: string; fake: Fake; open: (page: Page) => Promise<Locator>; own: boolean }[] = [
  { name: "the Runs view", fake: {}, open: runsView, own: true },
  { name: "the Tasks view", fake: { hostTasks: [] }, open: (p) => agents(p, "Task"), own: true },
  // the Monitor panel's list is read by App from the start, so opening the panel asks nothing new
  { name: "the Monitor panel", fake: { hostMonitors: { local: [mon()] } } as Fake, open: monitorPanel, own: false },
  { name: "the Settings card", fake: {}, open: settingsCard, own: true },
];

const reads = async (page: Page) => (await callsTo(page, "automatic_get")).length;
/** Waits until the host's answer to `automatic_get` has been asked for and drawn (more than `since` reads, then two frames), so that a "nothing is drawn" check is not made too early. */
async function answered(page: Page, since = 0) {
  await expect.poll(() => reads(page)).toBeGreaterThan(since);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** The local clock the page reads for an ISO time, as the banner writes it (the browser's own zone and locale). */
const clock = (page: Page, iso: string) =>
  page.evaluate((i) => new Date(i).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), iso);

/** Answers the in-app confirm: returns its text and presses the button called `name`. */
async function confirm(page: Page, name: string) {
  const dialog = page.locator("[data-confirm]");
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  await dialog.getByRole("button", { name, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  return text;
}
const stopped = (over: Record<string, unknown> = {}) => ({
  stopped: true,
  since: SINCE,
  channel: "cli",
  ended: 3,
  failed: 1,
  sweeping: false,
  fenced: true,
  ...over,
});
const running = (over: Record<string, unknown> = {}) => ({ stopped: false, fenced: true, ...over });

test.describe("M-i: a host with no switch", () => {
  test("the default mock answers null, and the Runs, Tasks, Monitor and Settings views draw no switch, no banner and no error line", async ({ page }) => {
    await boot(page, { hostTasks: [], hostMonitors: { local: [mon()] } } as Fake);
    for (const open of [settingsCard, runsView, (p: Page) => agents(p, "Task"), monitorPanel]) {
      const scope = await open(page);
      await expect(scope).toBeVisible();
      await page.waitForTimeout(400);
      await expect(page.getByTestId("automatic-stop-error")).toHaveCount(0);
      await expect(page.getByTestId("automatic-stop-banner")).toHaveCount(0);
      await expect(page.getByTestId("automatic-stop")).toHaveCount(0);
      await expect(page.getByTestId("automatic-stop-rearm")).toHaveCount(0);
      if (open === settingsCard) await page.keyboard.press("Escape");
    }
    expect((await callsTo(page, "automatic_get")).length).toBeGreaterThan(0);
    expect(await callsTo(page, "automatic_stop")).toHaveLength(0);
    expect(await callsTo(page, "automatic_rearm")).toHaveLength(0);
  });
});

for (const place of PLACES) {
  test.describe(`AC27: ${place.name}`, () => {
    test("a stopped host draws the banner with the title, since when, the channel, the counts and the re-arm button, and no stop button", async ({ page }) => {
      await boot(page, { ...place.fake, automatic: { local: stopped() } });
      const scope = await place.open(page);
      const banner = scope.getByTestId("automatic-stop-banner");
      await expect(banner).toHaveCount(1);
      await expect(banner).toContainText(WORDS.title);
      const when = await clock(page, SINCE);
      await expect(banner.getByTestId("automatic-stop-line")).toHaveText(`Từ ${when}, qua dòng lệnh. Đã dừng 3 lần chạy hoặc kiểm tra, 1 lần không dừng được.`);
      await expect(banner.getByTestId("automatic-stop-rearm")).toHaveText("Bật lại việc tự chạy");
      await expect(banner.getByTestId("automatic-stop-rearm")).toBeEnabled();
      await expect(scope.getByTestId("automatic-stop")).toHaveCount(0);
    });

    test("a running host draws the small stop button and no banner", async ({ page }) => {
      await boot(page, { ...place.fake, automatic: { local: running() } });
      const scope = await place.open(page);
      await expect(scope.getByTestId("automatic-stop")).toHaveText("Dừng việc tự chạy");
      await expect(scope.getByTestId("automatic-stop")).toBeEnabled();
      await expect(scope.getByTestId("automatic-stop-banner")).toHaveCount(0);
      await expect(scope.getByTestId("automatic-stop-rearm")).toHaveCount(0);
    });

    test("an error from automatic_get draws one error line, no banner and no button", async ({ page }) => {
      await boot(page, { ...place.fake, automatic: { local: { error: "host busy" } } });
      const scope = await place.open(page);
      await expect(scope.getByTestId("automatic-stop-error")).toContainText("host busy");
      await expect(scope.getByTestId("automatic-stop-banner")).toHaveCount(0);
      await expect(scope.getByTestId("automatic-stop")).toHaveCount(0);
      await expect(scope.getByTestId("automatic-stop-rearm")).toHaveCount(0);
    });

    test("a host that has no switch (answers null) shows none of it and sends neither command", async ({ page }) => {
      await boot(page, { ...place.fake, automatic: { local: null } });
      const before = await reads(page);
      const scope = await place.open(page);
      await answered(page, place.own ? before : 0);
      await expect(scope.getByTestId("automatic-stop-banner")).toHaveCount(0);
      await expect(scope.getByTestId("automatic-stop")).toHaveCount(0);
      await expect(scope.getByTestId("automatic-stop-error")).toHaveCount(0);
      expect(await callsTo(page, "automatic_stop")).toHaveLength(0);
      expect(await callsTo(page, "automatic_rearm")).toHaveLength(0);
    });
  });
}

test.describe("AC27 and AC41: the banner", () => {
  test("the banner says what is blocked, what still runs, and that a linked run waits and goes on after re-arm", async ({ page }) => {
    await boot(page, { automatic: { local: stopped() } });
    const banner = (await runsView(page)).getByTestId("automatic-stop-banner");
    await expect(banner).toContainText("quy tắc của monitor, quy tắc cột, extension, duyệt từ điện thoại hoặc Discord và bot hỏi đáp đều bị chặn");
    await expect(banner).toContainText(WORDS.still);
    await expect(banner).toContainText(WORDS.fetch);
    // AC41 / P2b: the full linked-run words of 3.10, ending with the restart clause
    await expect(banner).toContainText(WORDS.linked);
  });

  test("the line holds no failed count when none failed, and says Desktop or phone for those channels", async ({ page }) => {
    await boot(page, { automatic: { local: stopped({ channel: "phone", ended: 2, failed: 0 }) } });
    const line = (await runsView(page)).getByTestId("automatic-stop-line");
    const when = await clock(page, SINCE);
    await expect(line).toHaveText(`Từ ${when}, qua điện thoại. Đã dừng 2 lần chạy hoặc kiểm tra.`);
    await setFake(page, { automatic: { local: stopped({ channel: "desktop", ended: 0, failed: 0 }) } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(line).toHaveText(`Từ ${when}, qua Desktop. Đã dừng 0 lần chạy hoặc kiểm tra.`);
  });

  test("a sweep that goes on shows its own words instead of the counts, and the counts when it ends", async ({ page }) => {
    await boot(page, { automatic: { local: stopped({ sweeping: true, ended: 0, failed: 0 }) } });
    const line = (await runsView(page)).getByTestId("automatic-stop-line");
    await expect(line).toContainText("Đang dừng các lần chạy…");
    await expect(line).not.toContainText("Đã dừng");
    await setFake(page, { automatic: { local: stopped({ sweeping: false, ended: 2, failed: 0 }) } });
    // no focus, no click: the banner reads again by itself while the host sweeps
    await expect(line).toContainText("Đã dừng 2 lần chạy hoặc kiểm tra.", { timeout: 6000 });
    await expect(line).not.toContainText("Đang dừng");
  });

  test("the Runs view draws one banner per host, each with its own state, channel and counts", async ({ page }) => {
    await boot(page, {
      hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
      remote: { h1: { workflows: [wf], runs: [], gates: [] } },
      automatic: { local: stopped(), h1: stopped({ channel: "phone", ended: 5, failed: 0 }) },
    });
    const view = await runsView(page);
    const banners = view.getByTestId("automatic-stop-banner");
    await expect(banners).toHaveCount(2);
    await expect(banners.nth(0)).toContainText("Máy này");
    await expect(banners.nth(0)).toContainText("qua dòng lệnh. Đã dừng 3 lần chạy hoặc kiểm tra, 1 lần không dừng được.");
    await expect(banners.nth(1)).toContainText("Build box");
    await expect(banners.nth(1)).toContainText("qua điện thoại. Đã dừng 5 lần chạy hoặc kiểm tra.");
    // one host stopped, one running: a banner and a stop button, each asked for its own host
    await setFake(page, { automatic: { local: stopped(), h1: running() } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(banners).toHaveCount(1);
    await expect(view.getByTestId("automatic-stop")).toHaveCount(1);
    const asked = (await callsTo(page, "automatic_get")).map((c) => c.args);
    expect(asked).toContainEqual({});
    expect(asked).toContainEqual({ hostId: "h1" });
  });

  test("the switch is read again on window focus, and when a run arrives with the stop's reason code", async ({ page }) => {
    await boot(page, { automatic: { local: running() }, wfRuns: [run("wr-1", "Rule run", { state: "running" })] });
    const view = await runsView(page);
    await expect(view.getByTestId("automatic-stop")).toBeVisible();
    // a stop typed in a terminal fires no focus: the run that comes with the reason code is the cue
    await setFake(page, { automatic: { local: stopped() } });
    await emit(page, "task-event", { kind: "wfrun.updated", task: {}, execution: null, run: run("wr-1", "Rule run", { endReason: "stop" }) });
    await expect(view.getByTestId("automatic-stop-banner")).toBeVisible({ timeout: 5000 });
    await setFake(page, { automatic: { local: running() } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(view.getByTestId("automatic-stop-banner")).toHaveCount(0);
    await expect(view.getByTestId("automatic-stop")).toBeVisible();
  });
});

test.describe("AC27: re-arm", () => {
  test("re-arm asks one confirm, sends nothing on Hủy, and sends the command once on Bật lại, after which the banner goes and the stop button is back", async ({
    page,
  }) => {
    await boot(page, { automatic: { local: stopped() } });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop-rearm").click();
    const text = await confirm(page, "Hủy");
    expect(text).toContain("Bật lại việc tự chạy");
    expect(text).toContain("Host sẽ lại tự bắt đầu việc theo các quy tắc đã duyệt");
    expect(text).toContain("Lần chạy đã bị dừng không tự chạy lại");
    expect(text).toContain("Những thay đổi đã xếp hàng đề xuất không tự chạy; bạn duyệt từng cái");
    expect(await callsTo(page, "automatic_rearm")).toHaveLength(0);
    await expect(view.getByTestId("automatic-stop-banner")).toBeVisible();

    await view.getByTestId("automatic-stop-rearm").click();
    await confirm(page, "Bật lại");
    await expect.poll(async () => (await callsTo(page, "automatic_rearm")).map((c) => c.args)).toEqual([{}]);
    await expect(view.getByTestId("automatic-stop-banner")).toHaveCount(0);
    await expect(view.getByTestId("automatic-stop")).toBeVisible();
  });

  test("re-arm of a remote host names that host", async ({ page }) => {
    await boot(page, {
      hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
      remote: { h1: { workflows: [wf], runs: [], gates: [] } },
      automatic: { local: running(), h1: stopped() },
    });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop-rearm").click();
    await confirm(page, "Bật lại");
    await expect.poll(async () => (await callsTo(page, "automatic_rearm")).map((c) => c.args)).toEqual([{ hostId: "h1" }]);
    await expect(view.getByTestId("automatic-stop-banner")).toHaveCount(0);
  });

  test("the confirm names the linked runs the re-arm continues, and leaves the clause out when there are none (3.10 piece 2)", async ({ page }) => {
    await boot(page, { automatic: { local: stopped({ pausedLinked: 2 }) } });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop-rearm").click();
    const text = await confirm(page, "Hủy");
    expect(text).toContain("2 lần chạy nối với Việc đang chờ sẽ chạy tiếp");
    await setFake(page, { automatic: { local: stopped({ pausedLinked: 0 }) } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await view.getByTestId("automatic-stop-rearm").click();
    expect(await confirm(page, "Hủy")).not.toContain("lần chạy nối với Việc đang chờ");
  });

  test("a refused re-arm shows the host's own words in a toast and the banner stays", async ({ page }) => {
    await boot(page, { automatic: { local: stopped() }, automaticRearmError: "khóa kiểm toán chưa dùng được: mở khóa rồi thử lại" });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop-rearm").click();
    await confirm(page, "Bật lại");
    await expect(page.locator("#toasts [data-kind=error]")).toContainText("khóa kiểm toán chưa dùng được: mở khóa rồi thử lại");
    await expect(view.getByTestId("automatic-stop-banner")).toBeVisible();
    expect(await callsTo(page, "automatic_rearm")).toHaveLength(1);
  });

  test("a Desktop the host has not accepted sees re-arm disabled with the existing sentence and sends nothing", async ({ page }) => {
    await boot(page, {
      automatic: { local: stopped() },
      desktop: { state: "waiting", me: "abcdefgh1234", keys: [key("k1", "Mac", true), key("abcdefgh1234", "Mac (dev)", false)] },
    });
    const view = await runsView(page);
    await expect(view.getByTestId("automatic-stop-unaccepted")).toContainText("bấm Nhận cho khóa abcdefgh");
    const button = view.getByTestId("automatic-stop-rearm");
    await expect(button).toBeDisabled();
    await button.click({ force: true });
    await expect(page.locator("[data-confirm]")).toHaveCount(0);
    expect(await callsTo(page, "automatic_rearm")).toHaveLength(0);
  });
});

test.describe("AC27: the stop at the Desktop (D10)", () => {
  test("stop asks one confirm, sends nothing on Hủy, and on Dừng sends the command once and draws the banner with the Desktop channel", async ({ page }) => {
    await boot(page, { automatic: { local: running() }, automaticStopPatch: { ended: 0, failed: 0 } });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop").click();
    const text = await confirm(page, "Hủy");
    expect(text).toContain("Dừng việc tự chạy");
    expect(text).toContain("Host sẽ dừng mọi việc tự chạy (quy tắc của monitor, quy tắc cột, extension, duyệt từ điện thoại hoặc Discord, bot hỏi đáp)");
    expect(text).toContain("Lần chạy bạn tự bấm vẫn chạy. Lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại.");
    expect(await callsTo(page, "automatic_stop")).toHaveLength(0);
    await expect(view.getByTestId("automatic-stop-banner")).toHaveCount(0);

    await view.getByTestId("automatic-stop").click();
    await confirm(page, "Dừng");
    await expect.poll(async () => (await callsTo(page, "automatic_stop")).map((c) => c.args)).toEqual([{}]);
    const banner = view.getByTestId("automatic-stop-banner");
    await expect(banner).toBeVisible();
    await expect(banner.getByTestId("automatic-stop-line")).toContainText("qua Desktop. Đã dừng 0 lần chạy hoặc kiểm tra.");
    await expect(view.getByTestId("automatic-stop")).toHaveCount(0);
  });

  test("a refused stop shows the host's words in a toast and draws no banner", async ({ page }) => {
    await boot(page, { automatic: { local: running() }, automaticStopError: "host chưa ghi được trạng thái dừng" });
    const view = await runsView(page);
    await view.getByTestId("automatic-stop").click();
    await confirm(page, "Dừng");
    await expect(page.locator("#toasts [data-kind=error]")).toContainText("host chưa ghi được trạng thái dừng");
    await expect(view.getByTestId("automatic-stop-banner")).toHaveCount(0);
    await expect(view.getByTestId("automatic-stop")).toBeVisible();
  });

  test("a Desktop the host has not accepted sees the stop disabled with the existing sentence", async ({ page }) => {
    await boot(page, {
      automatic: { local: running() },
      desktop: { state: "waiting", me: "abcdefgh1234", keys: [key("k1", "Mac", true), key("abcdefgh1234", "Mac (dev)", false)] },
    });
    const view = await runsView(page);
    await expect(view.getByTestId("automatic-stop-unaccepted")).toContainText("bấm Nhận cho khóa abcdefgh");
    await expect(view.getByTestId("automatic-stop")).toBeDisabled();
    expect(await callsTo(page, "automatic_stop")).toHaveLength(0);
  });
});

test.describe("AC27: the run the stop ended", () => {
  test("a run with the stop's reason code shows Đã hủy and, under it, bị công tắc dừng; a run without the code shows nothing extra", async ({ page }) => {
    await boot(page, {
      wfRuns: [
        run("wr-1", "Ended by the switch", { endReason: "stop" }),
        run("wr-2", "Cancelled by hand"),
        run("wr-3", "Reason of another kind", { endReason: "other" }),
        run("wr-4", "Still going", { state: "running" }),
      ],
    });
    const view = await runsView(page);
    const row = (id: string) => view.getByTestId(`run-${id}`);
    await expect(row("wr-1")).toContainText("Đã hủy");
    await expect(row("wr-1").getByTestId("run-stopped-by-switch")).toHaveText("bị công tắc dừng");
    for (const id of ["wr-2", "wr-3", "wr-4"]) await expect(row(id).getByTestId("run-stopped-by-switch")).toHaveCount(0);
    await expect(row("wr-2")).toContainText("Đã hủy");
    // the detail of the run says it too
    await expect(view.getByTestId("run-stopped-by-switch")).toHaveCount(1);
    await row("wr-1").click();
    await expect(view.getByRole("heading", { name: "Ended by the switch" })).toBeVisible();
    await expect(view.getByTestId("run-stopped-by-switch")).toHaveCount(2);
    await row("wr-2").click();
    await expect(view.getByRole("heading", { name: "Cancelled by hand" })).toBeVisible();
    await expect(view.getByTestId("run-stopped-by-switch")).toHaveCount(1);
  });
});

test.describe("AC28: the void sentence and the residual-risk text", () => {
  test("a rule void for the fence says so, no other sentence changes, and Duyệt quy tắc approves it again", async ({ page }) => {
    await boot(page, {
      hostMonitors: {
        local: [mon({ id: "hm-1", name: "Fenced void", ruleVoid: "fence" }), mon({ id: "hm-2", name: "Workflow void", ruleHash: "x", ruleVoid: "workflow" })],
      },
    } as Fake);
    await page.getByRole("button", { name: "Monitor", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Monitor" });
    const fenced = panel.getByTestId("host-monitor-hm-1");
    await expect(fenced).toContainText(WORDS.void);
    await expect(fenced).not.toContainText("quy trình hoặc vai trò đã đổi");
    await expect(panel.getByTestId("host-monitor-hm-2")).toContainText("Quy tắc mất hiệu lực: quy trình hoặc vai trò đã đổi");
    await expect(panel.getByTestId("host-monitor-hm-2")).not.toContainText(WORDS.void);
    await fenced.getByRole("button", { name: "Duyệt quy tắc" }).click();
    await expect.poll(async () => (await callsTo(page, "host_monitor_rule_approve")).map((c) => c.args)).toEqual([{ id: "hm-1" }]);
    await expect(fenced).not.toContainText(WORDS.void);
    await expect(fenced).toContainText("Tự chạy, tối đa 2/giờ");
  });

  test("the residual text is in the row of a rule that waits or is void while the host does not fence, and in no other row", async ({ page }) => {
    await boot(page, {
      automatic: { local: running({ fenced: false }) },
      hostMonitors: {
        local: [
          mon({ id: "hm-1", name: "Waits" }),
          mon({ id: "hm-2", name: "Void", ruleVoid: "fence" }),
          mon({ id: "hm-3", name: "On", ruleOn: true, ruleHash: "h" }),
          mon({ id: "hm-4", name: "No rule", rule: null }),
        ],
      },
    } as Fake);
    await page.getByRole("button", { name: "Monitor", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Monitor" });
    for (const id of ["hm-1", "hm-2"]) {
      const note = panel.getByTestId(`host-monitor-${id}`).getByTestId("residual-risk");
      await expect(note).toHaveCount(1);
      await expect(note).toHaveAttribute("role", "note");
      await expect(note).toContainText("Khi host không rào được lần chạy, một lần chạy có thể sửa tệp của chính host");
      await expect(note).toContainText(WORDS.residualEnd);
    }
    for (const id of ["hm-3", "hm-4"]) await expect(panel.getByTestId(`host-monitor-${id}`).getByTestId("residual-risk")).toHaveCount(0);
  });

  test("the residual text is not in the document while the host fences, in the Monitor row", async ({ page }) => {
    await boot(page, { automatic: { local: running({ fenced: true }) }, hostMonitors: { local: [mon()] } } as Fake);
    const panel = await monitorPanel(page);
    await expect(panel.getByRole("button", { name: "Duyệt quy tắc" })).toBeVisible();
    await expect(page.getByTestId("residual-risk")).toHaveCount(0);
  });

  test("the residual text follows the host: it appears when the fence goes and is gone when the fence is back", async ({ page }) => {
    await boot(page, { automatic: { local: running({ fenced: true }) }, hostMonitors: { local: [mon()] } } as Fake);
    const panel = await monitorPanel(page);
    await expect(page.getByTestId("residual-risk")).toHaveCount(0);
    await setFake(page, { automatic: { local: running({ fenced: false }) } });
    await page.evaluate(() => window.dispatchEvent(new Event("iketerm:hosts-changed")));
    await expect(panel.getByTestId("residual-risk")).toHaveCount(1, { timeout: 20_000 });
    // the fence is back: the host says so, and the text leaves the row
    await setFake(page, { automatic: { local: running({ fenced: true }) } });
    await page.evaluate(() => window.dispatchEvent(new Event("iketerm:hosts-changed")));
    await expect(panel.getByTestId("residual-risk")).toHaveCount(0, { timeout: 20_000 });
    await expect(panel.getByRole("button", { name: "Duyệt quy tắc" })).toBeVisible();
  });

  test("Settings > Agent shows the residual text beside the allow-unfenced option while sandbox_get says the host does not fence, and not while it fences", async ({
    page,
  }) => {
    await boot(page, { sandbox: { off: true } });
    const settings = await settingsCard(page);
    const note = settings.getByTestId("residual-risk");
    await expect(note).toHaveCount(1);
    await expect(note).toHaveAttribute("role", "note");
    await expect(note).toContainText("Công tắc dừng và việc hủy hiệu lực chỉ bảo vệ host đã được rào từ đầu");
    await expect(note).toContainText(WORDS.residualEnd);
    // beside the option: below the allow switch, above the domain list
    const y = async (l: Locator) => (await l.boundingBox())!.y;
    expect(await y(note)).toBeGreaterThan(await y(settings.getByRole("switch", { name: "Cho chạy tự động khi không có hàng rào" })));
    expect(await y(note)).toBeLessThan(await y(settings.getByRole("textbox", { name: "Domain được ra mạng" })));
    // the sandbox goes on: the host fences, the text is not in the document
    await settings.getByRole("switch", { name: "Sandbox" }).click();
    await expect(settings.getByRole("switch", { name: "Sandbox" })).toBeChecked();
    await expect(settings.getByTestId("residual-risk")).toHaveCount(0);
  });

  test("Settings > Agent has no residual text for a host that fences from the start", async ({ page }) => {
    await boot(page, {});
    const settings = await settingsCard(page);
    await expect(settings.getByRole("switch", { name: "Cho chạy tự động khi không có hàng rào" })).toBeVisible();
    await expect(settings.getByTestId("residual-risk")).toHaveCount(0);
  });
});

test.describe("F1 follow-up: the Desktop's own state, the sweep limit, host switches and a host that drops", () => {
  test("when desktop_status cannot be read both buttons stay disabled, and no sentence of a Desktop that was not accepted is made up", async ({ page }) => {
    await boot(page, { automatic: { local: stopped() }, desktopStatusError: "host did not answer" });
    const view = await runsView(page);
    await expect(view.getByTestId("automatic-stop-banner")).toBeVisible();
    await expect.poll(async () => (await callsTo(page, "desktop_status")).length).toBeGreaterThan(0);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(view.getByTestId("automatic-stop-rearm")).toBeDisabled();
    await expect(view.getByTestId("automatic-stop-unaccepted")).toHaveCount(0);
    await expect(view.getByTestId("automatic-stop-error")).toHaveCount(0);
    await view.getByTestId("automatic-stop-rearm").click({ force: true });
    await expect(page.locator("[data-confirm]")).toHaveCount(0);
    // the same for the stop button of a running host
    await setFake(page, { automatic: { local: running() } });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(view.getByTestId("automatic-stop")).toBeDisabled();
    await expect(view.getByTestId("automatic-stop-unaccepted")).toHaveCount(0);
    await view.getByTestId("automatic-stop").click({ force: true });
    await expect(page.locator("[data-confirm]")).toHaveCount(0);
    expect(await callsTo(page, "automatic_rearm")).toHaveLength(0);
    expect(await callsTo(page, "automatic_stop")).toHaveLength(0);
  });

  test("a sweep the host never reports as done keeps the banner and its re-arm button after 5 minutes, says so under automatic-stop-late, and a window focus reads again", async ({
    page,
  }) => {
    await page.clock.install();
    await boot(page, { automatic: { local: stopped({ sweeping: true, ended: 0, failed: 0 }) } });
    const view = await runsView(page);
    const banner = view.getByTestId("automatic-stop-banner");
    await expect(banner.getByTestId("automatic-stop-line")).toContainText("Đang dừng các lần chạy…");
    await expect(view.getByTestId("automatic-stop-late")).toHaveCount(0);
    // under the limit: still reading once a second
    const r0 = await reads(page);
    await page.clock.runFor(10_000);
    expect(await reads(page)).toBeGreaterThan(r0);
    // past the limit: only the counts line is replaced; the banner, its title and its button stay, and there is no error line
    // one jump, not 302 fake seconds of ticks (each tick is a read and a render: on the macOS runner that alone passed the 30 s test timeout); the interval fires once and sees the limit
    await page.clock.fastForward(5 * 60_000 + 2_000);
    await expect(view.getByTestId("automatic-stop-late")).toHaveText("host chưa báo xong việc dừng sau 5 phút");
    await expect(banner).toContainText(WORDS.title);
    await expect(banner.getByTestId("automatic-stop-rearm")).toBeEnabled();
    await expect(view.getByTestId("automatic-stop-line")).toHaveCount(0);
    await expect(view.getByTestId("automatic-stop-error")).toHaveCount(0);
    // it gave up: the one-second read is off (the Monitor poll of App, every 15 s, may still read once in these 10 s)
    const r1 = await reads(page);
    await page.clock.runFor(10_000);
    expect(await reads(page)).toBeLessThanOrEqual(r1 + 1);
    // a window focus starts the read again, and the sweep words are back until the next limit
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(view.getByTestId("automatic-stop-line")).toContainText("Đang dừng các lần chạy…");
    await expect(view.getByTestId("automatic-stop-late")).toHaveCount(0);
    await page.clock.runFor(3_000);
    expect(await reads(page)).toBeGreaterThan(r1 + 2);
    // the host finishes: the counts
    await setFake(page, { automatic: { local: stopped({ sweeping: false, ended: 4, failed: 0 }) } });
    await page.clock.runFor(2_000);
    await expect(view.getByTestId("automatic-stop-line")).toContainText("Đã dừng 4 lần chạy hoặc kiểm tra.");
  });

  test("Settings > Agent: a slow stop answer of host A that arrives after the picker moved to host B does not draw A's stopped state under B", async ({
    page,
  }) => {
    await boot(page, {
      hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
      automatic: { local: running(), h1: running() },
      automaticStopDelayMs: { local: 1500 },
    });
    const settings = await settingsCard(page);
    await expect(settings.getByTestId("automatic-stop")).toBeVisible();
    await settings.getByTestId("automatic-stop").click();
    await confirm(page, "Dừng");
    // the stop of this machine is on its way: switch to the other host
    const picker = settings.getByRole("combobox", { name: "Máy" });
    await picker.click();
    await page.getByRole("option", { name: "Build box" }).click();
    await expect(picker).toContainText("Build box");
    await expect(settings.getByTestId("automatic-stop")).toBeVisible();
    // the answer of A comes while B is in view
    await expect.poll(() => page.evaluate(() => (window as any).__fake.state.automaticAnswered ?? [])).toEqual(["local"]);
    await page.waitForTimeout(500);
    await expect(settings.getByTestId("automatic-stop-banner")).toHaveCount(0);
    await expect(settings.getByTestId("automatic-stop")).toBeVisible();
    await expect(settings.getByTestId("automatic-stop")).toBeEnabled();
    // only the stop of A was sent, and A is stopped when it is in view again
    expect((await callsTo(page, "automatic_stop")).map((c) => c.args)).toEqual([{}]);
    await picker.click();
    await page.getByRole("option", { name: "Máy này" }).click();
    await expect(settings.getByTestId("automatic-stop-banner")).toBeVisible();
    await expect(settings.getByTestId("automatic-stop-line")).toContainText("qua Desktop");
  });

  test("the Monitor panel draws no banner and no stop button for a host that is no longer connected, and keeps this machine's", async ({ page }) => {
    await boot(page, {
      hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
      hostMonitors: { local: [mon()], h1: [mon({ id: "hm-2", name: "Remote bugs" })] },
      automatic: { local: stopped(), h1: running() },
    });
    const panel = await monitorPanel(page);
    await expect(panel.getByTestId("automatic-stop-banner")).toHaveCount(1);
    await expect(panel.getByTestId("automatic-stop")).toHaveCount(1);
    await expect(panel.getByTestId("automatic-stop")).toBeVisible();
    // the connection to h1 is lost: the poll runs again and h1's switch goes with its connection
    await setFake(page, { hostConn: { h1: { state: "lost" } } });
    await page.evaluate(() => window.dispatchEvent(new Event("iketerm:hosts-changed")));
    await expect(panel.getByTestId("automatic-stop")).toHaveCount(0);
    await expect(panel.getByTestId("automatic-stop-banner")).toHaveCount(1);
    await expect(panel.getByTestId("automatic-stop-banner")).toContainText(WORDS.title);
    await expect(panel.getByTestId("automatic-stop-error")).toHaveCount(0);
    // it comes back: the banner or the button is read again
    await setFake(page, { hostConn: { h1: { state: "connected" } } });
    await page.evaluate(() => window.dispatchEvent(new Event("iketerm:hosts-changed")));
    await expect(panel.getByTestId("automatic-stop")).toHaveCount(1);
  });
});
