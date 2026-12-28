import { expect, test, type Locator, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { en } from "../src/lib/en";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { newJob } from "../src/lib/jobs";
import { boardTab, boardWorld, mark, since } from "./board";
import { callsTo, emit, installTauri, setFake, stagePushGate, type Fake, refuseCalls } from "./mock";
import { card, hostRole, type World } from "./org";

// V3-1 (IKE-372), docs/v3-home-operations-spec.md 4.3 (criteria) and 4.5.4 (test ids, words, commands, mock). Written from the
// spec before the screen exists. Not here: AC20 and AC22 (`home.check.ts`), AC34 (`git diff`), AC35 (the QA round of the phase).
// The page's clock is installed, so a 10 s period is passed with `runFor` and no test sleeps.

const NOW = new Date("2026-12-23T10:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const mod = isMacRun ? "Meta" : "Control";

const EMPTY = {
  need: "Không có gì chờ bạn",
  running: "Không có gì đang chạy",
  stuck: "Không có Việc nào bị kẹt",
  done: "Chưa có gì xong trong 24 giờ qua",
};
const HEADING = { need: "Cần bạn", running: "Đang chạy", stuck: "Việc bị kẹt", done: "Vừa xong" };
type Section = keyof typeof HEADING;
const SECTIONS = Object.keys(HEADING) as Section[];
const READING = "Đang đọc…";
const PARTLY = "Chưa đọc được đủ";

// ---- fixtures, host-shaped

const task = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  prompt: "",
  cwd: "/r/app",
  // the root Task of a lần chạy quy trình has no repo on a real host
  repo: id.startsWith("tk-root-") ? null : "/r/app",
  desired: "active",
  observed: "succeeded",
  createdAt: ago(3000),
  updatedAt: ago(30),
  legacy: null,
  ...over,
});
const gate = (id: string, taskId: string, over: Record<string, unknown> = {}) => ({
  id,
  taskId,
  kind: "before_run",
  state: "pending",
  execution: null,
  createdAt: ago(10),
  decidedAt: null,
  decidedBy: null,
  ...over,
});
const stageGate = (id: string, run: string, stage: string, label: string) => gate(id, `tk-root-${run}`, { kind: "stage", run, stage, label });
const plan = (id: string, taskId: string, state: string, over: Record<string, unknown> = {}) => ({
  id,
  taskId,
  state,
  execution: null,
  createdAt: ago(20),
  ...over,
});
const stage = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  state: "running",
  round: 0,
  manual: false,
  steps: [{ id: "a", role: "ba", state: "running" }],
  ...over,
});
/** A run whose one stage is `<id>-s1`; its root Task is `tk-root-<id>`. */
const run = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  workflowId: "wf",
  name,
  taskId: `tk-root-${id}`,
  state: "running",
  ticket: "",
  createdAt: ago(60),
  decidedBy: "desktop",
  trace: {},
  stages: [stage(`${id}-s1`, "Làm")],
  ...over,
});
/** A run waiting at a manual stage. */
const manualRun = (id: string, name: string, stageName = "Đọc lại") => run(id, name, { stages: [stage(`${id}-s1`, stageName, { manual: true })] });
const proposal = (id: string, tokenName: string, over: Record<string, unknown> = {}) => ({
  id,
  tokenId: `tok-${id}`,
  tokenName,
  kind: "task",
  body: { title: `Đề xuất ${id}`, prompt: "p", cwd: "/r/app" },
  state: "pending",
  createdAt: ago(5),
  ...over,
});
const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
const onHost = (over: Record<string, unknown> = {}) => ({ workflows: [], runs: [], gates: [], tasks: [], requests: [], ...over });
/** A host with Việc, workflows and nothing in them. */
const world = (over: Record<string, unknown> = {}) => ({ hostWorkflows: true, wfWorkflows: [], viec: { cards: [] }, ...over });
const agent = (status: string, name: string, over: Record<string, unknown> = {}) => ({ status, sessionId: `s-${name}`, name, ...over });
const asking = (name: string) => agent("waiting", name, { waitingFor: "permission prompt" });
/** An ikeTerm job whose stages 1 to 3 ran: the tab with this activity waits at the manual stage 4. */
// `tabSeq` 1: the first Claude tab (the Shell tab of the start is 0). Without it a job matches every tab of its folder.
const JOB_OF_FOLDER = newJob({
  id: "a1b2c3",
  workflow: SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!,
  roles: SEED_ROLES,
  agents: { ba: "product-analyst" },
  repo: "/r/app",
  cwd: "/r/app",
  task: "Add CSV export",
  ticket: "TB-214",
  at: Date.parse("2026-11-26T09:00:00Z"),
});
const JOB = { ...JOB_OF_FOLDER, tabSeq: 1 };
const jobRun = (n: number, status: string, gateId: string | null = null) => ({
  id: `wf_${n}`,
  name: `ike-a1b2c3-${n}`,
  status: "completed",
  summary: "",
  phases: [],
  agents: [],
  updated: Date.parse("2026-11-26T10:00:00Z") + n,
  result: { ikeJob: "a1b2c3", status, gate: gateId, results: [] },
});
const atManualStage = { subagents: [], tasks: [], workflows: [jobRun(3, "DONE"), jobRun(2, "DONE"), jobRun(1, "GATE", "g")] };

/** A rule of the user's: a finished `feature` run whose `status` is GATE1 waits for them, until a prompt is sent after it. */
const GATE_RULE = {
  id: "g1",
  repo: "/r/app",
  workflow: "feature",
  label: "Chờ duyệt kế hoạch",
  field: "status",
  equals: "GATE1",
  show: "",
  actions: [{ label: "Duyệt", prompt: "ok" }],
};
const atGate = {
  subagents: [],
  tasks: [],
  workflows: [
    { id: "wf_g", name: "feature", status: "completed", summary: "", phases: [], agents: [], updated: NOW.getTime() - 60_000, result: { status: "GATE1" } },
  ],
};
/** The session was sent a prompt after that run: the gate is answered. */
const answeredGate = { model: null, messages: [], runs: [{ started: ago(0) }] };

// ---- the page

async function boot(page: Page, fake: Record<string, unknown> = {}) {
  await page.clock.install({ time: NOW });
  await installTauri(page, fake as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
const switcher = (page: Page) => page.getByRole("group", { name: "Chế độ xem" });
const viewButton = (page: Page, name: string) => switcher(page).getByRole("button", { name, exact: true });
const home = (page: Page) => page.getByTestId("home");
const section = (page: Page, s: Section) => page.getByTestId(`home-${s}`);
const row = (page: Page, id: string) => page.getByTestId(`home-row-${id}`);
const rows = (scope: Locator) => scope.locator('[data-testid^="home-row-"]');
const rowIds = (scope: Locator) => rows(scope).evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice("home-row-".length)));
const hostLine = (page: Page, id: string) => page.getByTestId(`home-host-${id}`);
const openButton = (scope: Locator) => scope.getByRole("button", { name: /^Mở( |$)/ });
const tick = (page: Page) => page.clock.runFor(10_500);

async function openHome(page: Page) {
  await viewButton(page, "Trang chủ").click();
  await expect(home(page)).toBeVisible();
}
async function start(page: Page, fake: Record<string, unknown> = {}) {
  await boot(page, fake);
  await openHome(page);
}
/** A new Claude tab (its agent is `agents[4000]`, then 4001, ...); answers its tab id. */
async function claudeTab(page: Page): Promise<string> {
  const n = (await callsTo(page, "pty_spawn")).length;
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(n);
  return (await callsTo(page, "pty_spawn"))[n].args.id as string;
}
/** Every row of every section is gone or never came, and each section says `text`. */
async function expectAllSay(page: Page, text: Record<Section, string>) {
  for (const s of SECTIONS) {
    await expect(section(page, s)).toContainText(text[s]);
    await expect(rows(section(page, s))).toHaveCount(0);
  }
}
/** Presses the row's "Mở" and expects the Agents view. */
async function openRow(page: Page, id: string) {
  await openHome(page);
  await openButton(row(page, id)).click();
  // a Việc opens as a modal dialog, which hides the rest of the window from the accessibility tree
  const agents = page.getByRole("group", { name: "Chế độ xem", includeHidden: true }).getByRole("button", { name: "Agents", exact: true, includeHidden: true });
  await expect(agents).toHaveAttribute("aria-pressed", "true");
  await expect(home(page)).toHaveCount(0);
}
const layoutButton = (page: Page, name: string) =>
  page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: new RegExp(`^${name}\\s*\\d*$`) });

// ---- the screen

test("AC1: the view switch offers Trang chủ, Terminal, Agents in this order, and the app starts on Terminal", async ({ page }) => {
  await boot(page);
  const buttons = switcher(page).getByRole("button");
  await expect(buttons).toHaveCount(3);
  for (const [i, name] of ["Trang chủ", "Terminal", "Agents"].entries()) await expect(buttons.nth(i)).toHaveAccessibleName(name);
  await expect(viewButton(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
  await expect(home(page)).toHaveCount(0);
});

test("AC2: the keyboard reaches Trang chủ and opens it, and nothing typed then reaches a terminal", async ({ page }) => {
  await boot(page, world({ agents: { 4000: asking("fix login") } }));
  const tab = await claudeTab(page);
  // a terminal keeps Tab for itself, so the walk starts on the button beside
  await viewButton(page, "Terminal").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(viewButton(page, "Trang chủ")).toBeFocused();
  const before = await mark(page);
  await page.keyboard.press("Enter");
  await expect(home(page)).toBeVisible();
  await page.keyboard.type("rm -rf");
  expect(await since(page, before, "pty_write")).toEqual([]);
  await viewButton(page, "Terminal").click();

  // WebKit leaves the focus where it was when a button is clicked: the app has to take it away from the terminal
  await page.locator(`[data-pane="${tab}"] .xterm-helper-textarea`).focus();
  await viewButton(page, "Trang chủ").dispatchEvent("click");
  await expect(home(page)).toBeVisible();
  const from = await mark(page);
  await page.keyboard.type("rm -rf");
  await page.keyboard.press("Enter");
  expect(await since(page, from, "pty_write")).toEqual([]);
});

test("4.5.3 The view: Tab on Home reaches a row's Mở and never goes into the terminal under Home", async ({ page }) => {
  await boot(page, world({ agents: { 4000: asking("fix login") } }));
  const tab = await claudeTab(page);
  await viewButton(page, "Trang chủ").focus();
  await page.keyboard.press("Enter");
  await expect(home(page)).toBeVisible();
  const from = await mark(page);
  const open = openButton(row(page, `tab-${tab}`));
  await expect(open).toBeVisible();
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[data-pane]")), `Tab ${i + 1} went into the hidden terminal`).toBe(false);
    reached = await open.evaluate((el) => el === document.activeElement);
  }
  expect(reached, "Tab reaches the row's button").toBe(true);
  await page.keyboard.press("Enter");
  await expect(home(page)).toHaveCount(0);
  await expect(viewButton(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
  expect(await since(page, from, "pty_write")).toEqual([]);
});

test("AC3: Home shows Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong in this order", async ({ page }) => {
  await start(page, world());
  const order = await home(page)
    .locator(SECTIONS.map((s) => `[data-testid="home-${s}"]`).join(", "))
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  expect(order).toEqual(SECTIONS.map((s) => `home-${s}`));
  for (const s of SECTIONS) await expect(section(page, s).getByRole("heading", { name: new RegExp(`^${HEADING[s]}`) })).toBeVisible();
});

test("AC4: with nothing to show, each section says so in its own words", async ({ page }) => {
  await start(page, world());
  await expectAllSay(page, EMPTY);
});

test("AC5: while a host has not answered, its sections read Đang đọc… and not the empty text", async ({ page }) => {
  await start(page, world({ hostFault: { local: { task_list: { never: true }, host_item_board: { never: true } } } }));
  for (const s of SECTIONS) await expect(section(page, s)).toContainText(READING);
  await page.clock.runFor(35_000);
  for (const s of SECTIONS) {
    await expect(section(page, s)).toContainText(READING);
    await expect(section(page, s)).not.toContainText(EMPTY[s]);
  }
});

test("AC6: in English the four headings and the four empty texts are English", async ({ page }) => {
  const t = (key: string) => {
    const value = (en as Record<string, string>)[key];
    expect(value, `en.ts has "${key}"`).toBeTruthy();
    expect(value).not.toBe(key);
    return value;
  };
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(page, world());
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: t("Trang chủ"), exact: true })
    .click();
  for (const s of SECTIONS) {
    await expect(section(page, s).getByRole("heading", { name: new RegExp(`^${t(HEADING[s])}`) })).toBeVisible();
    await expect(section(page, s)).toContainText(t(EMPTY[s]));
    await expect(section(page, s)).not.toContainText(EMPTY[s]);
  }
});

// ---- Cần bạn

test("AC7: the tab rows are the tabs of the Board's Cần bạn column, each with its title, repo and why it waits", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "board"));
  await boot(
    page,
    world({
      agents: {
        4000: agent("idle", "csv job"),
        4001: asking("fix login"),
        4002: agent("busy", "write tests"),
        4003: agent("idle", "resting"),
        4004: agent("idle", "plan ready"),
        4005: agent("idle", "plan answered"),
      },
      jobs: JSON.stringify([JOB]),
      gateRules: JSON.stringify([GATE_RULE]),
      activity: { "s-csv job": atManualStage, "s-plan ready": atGate, "s-plan answered": atGate },
      digest: { "s-plan answered": answeredGate },
    }),
  );
  const job = await claudeTab(page);
  const ask = await claudeTab(page);
  await claudeTab(page);
  await claudeTab(page);
  const gated = await claudeTab(page);
  await claudeTab(page);

  await viewButton(page, "Agents").click();
  const column = page.locator("main").getByRole("region", { name: "Cần bạn", exact: true });
  await expect(column.getByTestId("agent-card")).toHaveCount(3, { timeout: 8000 });
  for (const name of ["csv job", "fix login", "plan ready"]) await expect(column.getByTestId("agent-card").filter({ hasText: name })).toHaveCount(1);

  await openHome(page);
  const tabRows = section(page, "need").locator('[data-testid^="home-row-tab-"]');
  await expect(tabRows).toHaveCount(3);
  for (const [id, title, why] of [
    [gated, "plan ready", /Chờ duyệt kế hoạch/],
    [job, "csv job", /giai đoạn 4/i],
    [ask, "fix login", /permission prompt/],
  ] as const) {
    const r = section(page, "need").getByTestId(`home-row-tab-${id}`);
    await expect(r).toContainText(title);
    await expect(r).toContainText("app");
    await expect(r).toContainText(why);
    await expect(openButton(r)).toHaveText("Mở");
    await expect(openButton(r)).toHaveAccessibleName(`Mở ${title}`);
  }
});

test("AC8: the Monitor count is one row with the top bar's number, and its Mở opens the Monitor panel", async ({ page }) => {
  const at = NOW.getTime() - 60_000;
  const monitor = {
    id: "m1",
    name: "CI develop",
    repo: "/r/app",
    kind: "ci",
    tool: "gitlab",
    params: { events: "failed" },
    everySec: 86400,
    on: true,
    target: { sessionId: "s1", name: "Claude" },
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  const line = (id: string) => ({ id, monitorId: "m1", at, lines: [{ text: "Pipeline failed" }], prompt: "CI failed" });
  await boot(
    page,
    world({
      monitorsJson: JSON.stringify({
        monitors: [monitor],
        snapshots: { m1: {} },
        lastRun: { m1: at },
        errors: {},
        events: [],
        inbox: [line("i1"), line("i2")],
      }),
    }),
  );
  await expect(page.getByRole("button", { name: "Monitor, 2 việc cần xem", exact: true })).toBeVisible();
  await openHome(page);
  const r = section(page, "need").getByTestId("home-row-monitor");
  await expect(r).toContainText("Monitor: 2 việc cần xem");
  const panel = page.getByRole("complementary", { name: "Monitor", exact: true });
  await expect(panel).toHaveCount(0);
  await openButton(r).click();
  await expect(panel).toBeVisible();
  // it opens, it never closes: a second click leaves the panel there
  await openButton(r).click();
  await expect(panel).toBeVisible();
});

test("AC9: each pending gate is a row; the gates of a run's stages are one row of the run with everything it waits for", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-g", "Phát hành bản vá")],
      wfRuns: [run("wr-1", "Kiểm tra bản dịch", { stages: [stage("check", "Soát"), stage("ship", "Đẩy")] })],
      wfGates: [
        gate("gt-a", "tk-g"),
        gate("gt-u", "tk-unknown", { kind: "after_result" }),
        stageGate("gt-s", "wr-1", "check", "Đọc soát"),
        stagePushGate({ id: "gt-p", taskId: "tk-root-wr-1", run: "wr-1", stage: "ship" }),
      ],
      remote: { h1: onHost({ tasks: [task("tk-r", "Dọn nhật ký cũ")], gates: [gate("gt-r", "tk-r")] }) },
    }),
  );
  const need = section(page, "need");
  await expect(need.getByTestId("home-row-gate-local-gt-a")).toContainText("Phát hành bản vá");
  await expect(need.getByTestId("home-row-gate-local-gt-a")).toContainText("Máy này");
  await expect(need.getByTestId("home-row-gate-local-gt-u")).toContainText("tk-unknown");
  await expect(need.getByTestId("home-row-gate-h1-gt-r")).toContainText("Dọn nhật ký cũ");
  await expect(need.getByTestId("home-row-gate-h1-gt-r")).toContainText("build-01");
  const waiting = need.getByTestId("home-row-run-local-wr-1");
  await expect(waiting).toContainText("Kiểm tra bản dịch");
  await expect(waiting).toContainText("Máy này");
  await expect(waiting).toContainText("Cần bạn duyệt giai đoạn: Đọc soát");
  await expect(waiting).toContainText("Chờ bạn duyệt push");
  await expect(home(page).getByTestId("home-row-run-local-wr-1")).toHaveCount(1);
  // the stage gates are no rows of their own
  await expect(home(page).locator('[data-testid^="home-row-gate-"]')).toHaveCount(3);
  await expect(need).not.toContainText(EMPTY.need);
});

test("AC10: each proposed Plan is a row with its Task's title, or its id, and its host", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-p1", "Lên kế hoạch A"), task("tk-p3", "Kế hoạch đã xong")],
      plans: {
        local: [plan("pl-1", "tk-p1", "proposed"), plan("pl-2", "tk-gone", "proposed"), plan("pl-3", "tk-p3", "done")],
        h1: [plan("pl-4", "tk-p4", "proposed")],
      },
      remote: { h1: onHost({ tasks: [task("tk-p4", "Lên kế hoạch B")] }) },
    }),
  );
  const need = section(page, "need");
  await expect(need.getByTestId("home-row-plan-local-pl-1")).toContainText("Lên kế hoạch A");
  await expect(need.getByTestId("home-row-plan-local-pl-1")).toContainText("Máy này");
  await expect(need.getByTestId("home-row-plan-local-pl-2")).toContainText("tk-gone");
  await expect(need.getByTestId("home-row-plan-h1-pl-4")).toContainText("Lên kế hoạch B");
  await expect(need.getByTestId("home-row-plan-h1-pl-4")).toContainText("build-01");
  await expect(need.locator('[data-testid^="home-row-plan-"]')).toHaveCount(3);
});

test("AC11: each pending proposal is a row with its origin and host", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      api: { tokens: [], requests: [proposal("rq-1", "ci-bot"), proposal("rq-old", "gone-bot", { state: "rejected" })] },
      remote: { h1: onHost({ requests: [proposal("rq-2", "release-bot")] }) },
    }),
  );
  const need = section(page, "need");
  await expect(need.getByTestId("home-row-request-local-rq-1")).toContainText("ci-bot");
  await expect(need.getByTestId("home-row-request-local-rq-1")).toContainText("Máy này");
  await expect(need.getByTestId("home-row-request-h1-rq-2")).toContainText("release-bot");
  await expect(need.getByTestId("home-row-request-h1-rq-2")).toContainText("build-01");
  await expect(need.locator('[data-testid^="home-row-request-"]')).toHaveCount(2);
});

test("AC12: gate, waiting run, Plan and proposal rows say their host's fence", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-g", "Phát hành"), task("tk-p", "Kế hoạch")],
      wfRuns: [manualRun("wr-m", "Soát tay")],
      wfGates: [gate("gt-l", "tk-g")],
      plans: { local: [plan("pl-l", "tk-p", "proposed")] },
      api: { tokens: [], requests: [proposal("rq-l", "ci-bot")] },
      remote: { h1: onHost({ tasks: [task("tk-r", "Từ xa")], gates: [gate("gt-r", "tk-r")] }) },
      hostFault: { h1: { sandbox_get: { error: "fence file unreadable" } } },
    }),
  );
  const local = ["gate-local-gt-l", "run-local-wr-m", "plan-local-pl-l", "request-local-rq-l"];
  const say = async (word: string) => {
    for (const id of local) await expect(row(page, id), id).toContainText(word);
  };
  await say("Có hàng rào");
  // a failed fence read is said on the row, and is not a missing part of the host (AC38)
  await expect(row(page, "gate-h1-gt-r")).toContainText("Chưa đọc được hàng rào");
  await expect(hostLine(page, "h1")).toHaveCount(0);
  // off, missing on this OS, and a host older than the fence
  for (const sandbox of [{ off: true }, { missing: "windows" }, null]) {
    await setFake(page, { sandbox: { off: false } });
    await tick(page);
    await say("Có hàng rào");
    await setFake(page, { sandbox });
    await tick(page);
    await say("Không có hàng rào");
  }
});

// ---- Đang chạy, Việc bị kẹt, Vừa xong

test("AC13: each busy Claude tab that is not under Cần bạn is a row of Đang chạy", async ({ page }) => {
  await boot(
    page,
    world({
      agents: { 4000: agent("busy", "csv job"), 4001: agent("busy", "write docs"), 4002: asking("fix login") },
      jobs: JSON.stringify([JOB]),
      activity: { "s-csv job": atManualStage },
    }),
  );
  const job = await claudeTab(page);
  const busy = await claudeTab(page);
  const ask = await claudeTab(page);
  await openHome(page);
  await expect(section(page, "need").getByTestId(`home-row-tab-${job}`)).toBeVisible();
  await expect(section(page, "need").getByTestId(`home-row-tab-${ask}`)).toBeVisible();
  await expect(section(page, "running").getByTestId(`home-row-tab-${busy}`)).toContainText("write docs");
  await expect(rows(section(page, "running"))).toHaveCount(1);
});

test("AC14: a running run that waits for nothing and a running Plan are one row each; their steps and roots are not rows", async ({ page }) => {
  const step = (id: string, title: string, link: Record<string, unknown>) => task(id, title, { observed: "running", ...link });
  await start(
    page,
    world({
      hosts: [H1],
      wfRuns: [run("wr-go", "Rà soát hằng đêm"), manualRun("wr-wait", "Chờ người")],
      hostTasks: [
        task("tk-root-wr-go", "Gốc quy trình", { observed: "running" }),
        task("tk-root-wr-wait", "Gốc đang chờ", { observed: "running" }),
        step("tk-wstep", "Bước quy trình", { run: { run: "wr-go", stage: "wr-go-s1", step: "a", round: 0 } }),
        task("tk-plan", "Kế hoạch đang chạy"),
        step("tk-pstep", "Bước Plan", { plan: { plan: "pl-run", step: "k" } }),
        task("tk-ok", "Kế hoạch đã duyệt"),
        task("tk-again", "Gốc đang tự chạy", { observed: "running" }),
      ],
      plans: { local: [plan("pl-run", "tk-plan", "running"), plan("pl-ok", "tk-ok", "approved"), plan("pl-old", "tk-again", "done")] },
      remote: { h1: onHost({ runs: [run("wr-far", "Đóng gói ban đêm")] }) },
    }),
  );
  const running = section(page, "running");
  await expect(running.getByTestId("home-row-run-local-wr-go")).toContainText("Rà soát hằng đêm");
  await expect(running.getByTestId("home-row-run-local-wr-go")).toContainText("Máy này");
  await expect(running.getByTestId("home-row-run-h1-wr-far")).toContainText("build-01");
  await expect(running.getByTestId("home-row-plan-local-pl-run")).toContainText("Kế hoạch đang chạy");
  await expect(running.getByTestId("home-row-plan-local-pl-ok")).toContainText("Kế hoạch đã duyệt");
  // the root of a Plan is a row of its own only while it runs itself
  await expect(running.getByTestId("home-row-task-local-tk-again")).toBeVisible();
  await expect(section(page, "need").getByTestId("home-row-run-local-wr-wait")).toBeVisible();
  expect((await rowIds(running)).sort()).toEqual(["plan-local-pl-ok", "plan-local-pl-run", "run-h1-wr-far", "run-local-wr-go", "task-local-tk-again"]);
});

test("AC15: every other running Task is a row, and the running ones are asked for by themselves", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-a", "Viết test cho hộp Việc", { observed: "running" })],
      remote: { h1: onHost({ tasks: [task("tk-b", "Nén ảnh", { observed: "running" })] }) },
    }),
  );
  const running = section(page, "running");
  await expect(running.getByTestId("home-row-task-local-tk-a")).toContainText("Viết test cho hộp Việc");
  await expect(running.getByTestId("home-row-task-local-tk-a")).toContainText("Máy này");
  await expect(running.getByTestId("home-row-task-h1-tk-b")).toContainText("Nén ảnh");
  await expect(running.getByTestId("home-row-task-h1-tk-b")).toContainText("build-01");
  await expect(rows(running)).toHaveCount(2);
  const asked = (await callsTo(page, "task_list")).map((c) => c.args);
  for (const args of [{ limit: 200 }, { observed: "running", limit: 200 }]) {
    expect(asked).toContainEqual(args);
    expect(asked).toContainEqual({ hostId: "h1", ...args });
  }
});

test("AC16: Mở on a tab row shows Terminal with that tab selected", async ({ page }) => {
  await boot(page, world({ agents: { 4000: asking("tab a"), 4001: agent("busy", "tab b") } }));
  const a = await claudeTab(page);
  const b = await claudeTab(page);
  const pane = (id: string) => page.locator(`[data-pane="${id}"]`);
  // a tab that is not the selected one, the other one, then the selected one again
  for (const [id, other] of [
    [a, b],
    [b, a],
    [b, a],
  ]) {
    await openHome(page);
    await openButton(row(page, `tab-${id}`)).click();
    await expect(home(page)).toHaveCount(0);
    await expect(viewButton(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
    await expect(pane(id)).toBeVisible();
    await expect(pane(other)).toBeHidden();
  }
});

test("AC17: Mở on a gate, Plan, proposal or Task row shows that item of that host, on this machine and a remote one", async ({ page }) => {
  test.slow();
  const held = (tag: string, where: string) => ({
    tasks: [
      task(`tk-g-${tag}`, `Cổng ${where}`),
      task(`tk-p-${tag}`, `Kế hoạch ${where}`),
      task(`tk-t-${tag}`, `Task đang chạy ${where}`, { observed: "running" }),
    ],
    gates: [gate(`gt-${tag}`, `tk-g-${tag}`)],
    plans: [plan(`pl-${tag}`, `tk-p-${tag}`, "proposed")],
    requests: [proposal(`rq-${tag}`, `bot-${tag}`)],
  });
  const local = held("l", "máy này");
  const far = held("r", "từ xa");
  await boot(
    page,
    world({
      hosts: [H1],
      hostTasks: local.tasks,
      wfGates: local.gates,
      plans: { local: local.plans, h1: far.plans },
      api: { tokens: [], requests: local.requests },
      remote: { h1: onHost({ tasks: far.tasks, gates: far.gates, requests: far.requests }) },
    }),
  );
  for (const [hostId, tag, where] of [
    ["local", "l", "máy này"],
    ["h1", "r", "từ xa"],
  ]) {
    await openRow(page, `gate-${hostId}-gt-${tag}`);
    await expect(layoutButton(page, "Task")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(`host-gate-gt-${tag}`)).toBeVisible();

    await openRow(page, `plan-${hostId}-pl-${tag}`);
    await expect(page.getByTestId("task-detail")).toContainText(`Kế hoạch ${where}`);
    await expect(page.getByTestId(`plan-pl-${tag}`)).toBeVisible();

    await openRow(page, `request-${hostId}-rq-${tag}`);
    await expect(layoutButton(page, "Task")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(`api-request-rq-${tag}`)).toBeInViewport();

    await openRow(page, `task-${hostId}-tk-t-${tag}`);
    await expect(page.getByTestId("task-detail")).toContainText(`Task đang chạy ${where}`);
  }
});

test("AC18: Mở on a run's row, waiting, running or ended, shows Quy trình with that run open", async ({ page }) => {
  const ended = (id: string, name: string) => run(id, name, { state: "done", endedAt: ago(5), stages: [stage(`${id}-s1`, "Làm", { state: "succeeded" })] });
  await boot(
    page,
    world({
      hosts: [H1],
      wfRuns: [manualRun("wr-wait", "Đang chờ"), run("wr-go", "Đang đi"), ended("wr-end", "Đã xong rồi")],
      remote: { h1: onHost({ runs: [run("wr-far", "Ở xa")] }) },
    }),
  );
  for (const [id, stageId] of [
    ["run-local-wr-go", "wr-go-s1"],
    ["run-local-wr-end", "wr-end-s1"],
    ["run-h1-wr-far", "wr-far-s1"],
    ["run-local-wr-wait", "wr-wait-s1"],
  ]) {
    await openRow(page, id);
    await expect(layoutButton(page, "Quy trình")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(`run-stage-${stageId}`)).toBeVisible();
  }
});

test("AC19: Mở on a Việc row shows Việc with that Việc's detail open", async ({ page }) => {
  const blocked = (id: string, title: string) => card(id, "doing", { title, blocked: true, blockedReason: "chờ VIEC-9" });
  await boot(page, world({ viec: { cards: [blocked("wi-1", "Đổi cổng mặc định"), blocked("wi-2", "Nén ảnh đính kèm")] } }));
  await openRow(page, "viec-wi-2");
  await expect(page.getByTestId("viec-detail")).toContainText("Nén ảnh đính kèm");
  await page.keyboard.press("Escape");
  await expect(layoutButton(page, "Việc")).toHaveAttribute("aria-pressed", "true");
});

test("AC21: Việc bị kẹt lists the open Việc that are blocked, with the reason, or whose newest Lượt giao failed", async ({ page }) => {
  const newest = (state: string) => ({ task: "tk-n", state, createdAt: ago(60), execution: null, run: null });
  const failed = { newest: newest("failed"), needsYou: true, why: ["failed"], linked: 1 };
  const blocked = { blocked: true, blockedReason: "chờ VIEC-39" };
  await start(
    page,
    world({
      viec: {
        cards: [
          card("wi-blk", "doing", { title: "Đổi cổng mặc định", ...blocked }),
          { ...card("wi-fail", "review", { title: "Nén ảnh" }), ...failed },
          card("wi-back", "backlog", { title: "Chờ xếp mà bị chặn", ...blocked }),
          { ...card("wi-ok", "doing", { title: "Đang ổn" }), newest: newest("succeeded"), linked: 1 },
          { ...card("wi-gate", "doing", { title: "Chờ duyệt" }), needsYou: true, why: ["gate_pending"] },
          card("wi-done", "done", { title: "Đã xong", ...blocked }),
          { ...card("wi-cut", "cancelled", { title: "Đã hủy" }), ...failed },
        ],
      },
    }),
  );
  const stuck = section(page, "stuck");
  await expect(stuck.getByTestId("home-row-viec-wi-blk")).toContainText("Đổi cổng mặc định");
  await expect(stuck.getByTestId("home-row-viec-wi-blk")).toContainText("chờ VIEC-39");
  await expect(stuck.getByTestId("home-row-viec-wi-fail")).toContainText("Nén ảnh");
  await expect(stuck.getByTestId("home-row-viec-wi-back")).toBeVisible();
  expect((await rowIds(stuck)).sort()).toEqual(["viec-wi-back", "viec-wi-blk", "viec-wi-fail"]);
});

test("AC23: Vừa xong lists what succeeded or failed in 24 hours, newest first, at most 20", async ({ page }) => {
  const DAY = 24 * 60;
  const ended = (id: string, state: string, minutes: number) => run(id, `Quy trình ${id}`, { state, endedAt: ago(minutes), createdAt: ago(minutes + 3) });
  const planStep = (id: string, planId: string, minutes: number) => task(id, `Bước ${id}`, { updatedAt: ago(minutes), plan: { plan: planId, step: "k" } });
  await start(
    page,
    world({
      hosts: [H1],
      wfRuns: [ended("wr-ok", "done", 5), ended("wr-bad", "failed", 15), ended("wr-cut", "cancelled", 2), ended("wr-old", "done", DAY + 60)],
      hostTasks: [
        task("tk-ok", "Cập nhật tài liệu", { updatedAt: ago(25) }),
        task("tk-bad", "Tăng phiên bản", { observed: "failed", updatedAt: ago(35) }),
        task("tk-cut", "Đã hủy", { observed: "cancelled", desired: "cancelled", updatedAt: ago(1) }),
        task("tk-old", "Hôm kia", { updatedAt: ago(DAY + 60) }),
        task("tk-gated", "Còn chờ duyệt", { updatedAt: ago(1) }),
        task("tk-root-wr-ok", "Gốc quy trình", { updatedAt: ago(1) }),
        task("tk-wstep", "Bước quy trình", { updatedAt: ago(1), run: { run: "wr-ok", stage: "wr-ok-s1", step: "a", round: 0 } }),
        task("tk-plan", "Kế hoạch đã xong", { updatedAt: ago(120) }),
        planStep("tk-pstep", "pl-done", 20),
        task("tk-plan-bad", "Kế hoạch hỏng", { updatedAt: ago(120) }),
        task("tk-plan-cut", "Kế hoạch đã bỏ", { updatedAt: ago(120) }),
      ],
      wfGates: [gate("gt-w", "tk-gated", { kind: "after_result" })],
      plans: {
        local: [
          // ended by its last step, though proposed and approved long before
          plan("pl-done", "tk-plan", "done", { createdAt: ago(3 * DAY), decidedAt: ago(2 * DAY) }),
          plan("pl-bad", "tk-plan-bad", "failed", { createdAt: ago(100), decidedAt: ago(40) }),
          plan("pl-cut", "tk-plan-cut", "cancelled", { createdAt: ago(3) }),
        ],
      },
      remote: { h1: onHost({ tasks: [task("tk-far", "Ở máy build", { updatedAt: ago(50) })] }) },
    }),
  );
  const done = section(page, "done");
  const expected: [string, string, string][] = [
    ["run-local-wr-ok", "Quy trình wr-ok", "Xong"],
    ["run-local-wr-bad", "Quy trình wr-bad", "Lỗi"],
    ["plan-local-pl-done", "Kế hoạch đã xong", "Xong"],
    ["task-local-tk-ok", "Cập nhật tài liệu", "Xong"],
    ["task-local-tk-bad", "Tăng phiên bản", "Lỗi"],
    ["plan-local-pl-bad", "Kế hoạch hỏng", "Lỗi"],
    ["task-h1-tk-far", "Ở máy build", "Xong"],
  ];
  await expect(rows(done)).toHaveCount(expected.length);
  expect(await rowIds(done)).toEqual(expected.map(([id]) => id));
  for (const [id, title, outcome] of expected) {
    await expect(done.getByTestId(`home-row-${id}`)).toContainText(title);
    await expect(done.getByTestId(`home-row-${id}`).getByText(outcome, { exact: true })).toBeVisible();
  }

  // 25 finished: the 20 newest
  const many = Array.from({ length: 25 }, (_, i) => task(`tk-m${i + 1}`, `Việc số ${i + 1}`, { updatedAt: ago(i + 1) }));
  await setFake(page, { hosts: [], hostTasks: many, wfRuns: [], wfGates: [], plans: {} });
  await tick(page);
  await expect(rows(done)).toHaveCount(20);
  expect(await rowIds(done)).toEqual(many.slice(0, 20).map((t) => `task-local-${t.id}`));
});

test("AC24: when a host gives as many Tasks as were asked, Vừa xong says only the 200 newest were looked at", async ({ page }) => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => task(`tk-${i}`, `Số ${i}`, { updatedAt: ago(i + 1) }));
  const note = "Chỉ xét 200 Task mới nhất";
  await start(page, world({ hostTasks: many(199) }));
  await expect(rows(section(page, "done"))).toHaveCount(20);
  await expect(section(page, "done")).not.toContainText(note);
  await setFake(page, { hostTasks: many(200) });
  await tick(page);
  await expect(section(page, "done")).toContainText(note);
});

// ---- hosts, cost and old versions

test("AC25: a remote host that is not connected says so, and gets no connect and no read", async ({ page }) => {
  await boot(
    page,
    world({
      hosts: [H1, { id: "h2", name: "build-02", destination: "me@build-02" }],
      hostConn: { h2: { state: "disconnected" } },
      remote: { h1: onHost(), h2: onHost({ tasks: [task("tk-h2", "Không được đọc", { observed: "running" })] }) },
    }),
  );
  const from = await mark(page);
  await openHome(page);
  await expect(hostLine(page, "h2")).toContainText("build-02: chưa nối");
  for (let i = 0; i < 3; i++) await tick(page);
  const calls = await since(page, from, /./);
  // the connected host was read again and again in the same time, so the silence about the other one means something
  expect(calls.filter((c) => c.cmd === "task_list" && c.args.hostId === "h1").length).toBeGreaterThanOrEqual(4);
  expect(calls.filter((c) => c.args?.hostId === "h2").map((c) => c.cmd)).toEqual([]);
  expect(calls.filter((c) => c.cmd === "host_connect")).toEqual([]);
  await expect(home(page)).not.toContainText("Không được đọc");
});

test("AC26: a host whose read fails says why, keeps the rows it gave, and leaves the other hosts alone", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-here", "Chạy ở máy này", { observed: "running" })],
      remote: { h1: onHost({ tasks: [task("tk-far", "Chạy ở máy build", { observed: "running" })] }) },
    }),
  );
  const far = row(page, "task-h1-tk-far");
  await expect(far).toBeVisible();
  await setFake(page, { hostFault: { h1: { task_list: { error: "hết thời gian chờ" } } } });
  await tick(page);
  await expect(hostLine(page, "h1")).toContainText("build-01: không đọc được");
  await expect(hostLine(page, "h1")).toContainText("hết thời gian chờ");
  await expect(far).toBeVisible();
  // nothing to show in Cần bạn while a host cannot be read: not "nothing waits"
  await expect(section(page, "need")).toContainText(PARTLY);
  await expect(section(page, "need")).not.toContainText(EMPTY.need);
  await setFake(page, { wfGates: [gate("gt-new", "tk-here")] });
  await tick(page);
  await expect(row(page, "gate-local-gt-new")).toBeVisible();
  await expect(row(page, "task-local-tk-here")).toBeVisible();
  await expect(hostLine(page, "local")).toHaveCount(0);
});

test("AC27: a host that never answers, a slow one and a failing one do not hold back the others", async ({ page }) => {
  const host = (id: string) => ({ id, name: `build-${id}`, destination: `me@${id}` });
  const one = (id: string) => onHost({ tasks: [task(`tk-${id}`, `Chạy trên ${id}`, { observed: "running" })] });
  await start(
    page,
    world({
      hosts: ["mute", "slow", "bad", "good"].map(host),
      remote: { mute: one("mute"), slow: one("slow"), bad: one("bad"), good: one("good") },
      hostTasks: [task("tk-here", "Chạy ở máy này", { observed: "running" })],
      hostFault: {
        mute: { "*": { never: true } },
        slow: { "*": { delayMs: 25_000 } },
        bad: { "*": { error: "connection reset" } },
      },
    }),
  );
  await expect(row(page, "task-good-tk-good")).toBeVisible();
  await expect(row(page, "task-local-tk-here")).toBeVisible();
  await expect(hostLine(page, "bad")).toContainText("build-bad: không đọc được");
  await expect(row(page, "task-slow-tk-slow")).toHaveCount(0);

  // the next periods still read the others, and the mute one is not asked again while its read is out
  // each round reads the list of waits first (4E.9, D2): that is the read that stays out
  const asked = async () => (await callsTo(page, "host_place_list")).filter((c) => c.args?.hostId === "mute").length;
  const before = await asked();
  expect(before).toBeGreaterThan(0);
  await setFake(page, { wfGates: [gate("gt-new", "tk-here")] });
  await tick(page);
  await expect(row(page, "gate-local-gt-new")).toBeVisible();
  // the proposal queue is one poll over every host: a mute one must not stop it for the others
  await page.evaluate((r) => ((window as any).__fake.state.remote.good.requests = [r]), proposal("rq-new", "ci-bot"));
  await tick(page);
  await expect(row(page, "request-good-rq-new")).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(row(page, "task-slow-tk-slow")).toBeVisible();
  expect(await asked()).toBe(before);
  await expect(row(page, "task-mute-tk-mute")).toHaveCount(0);
});

test("AC28: with the local host down Home shows the tab rows and why; while it starts the host sections read Đang đọc…", async ({ page }) => {
  await boot(page, world({ agents: { 4000: asking("fix login") } }));
  const tab = await claudeTab(page);
  await openHome(page);
  await expect(row(page, `tab-${tab}`)).toBeVisible();
  await viewButton(page, "Terminal").click();

  await setFake(page, { hostDown: "không mở được cổng" });
  await openHome(page);
  await expect(hostLine(page, "local")).toContainText("Máy này: không đọc được");
  await expect(hostLine(page, "local")).toContainText("không mở được cổng");
  await expect(row(page, `tab-${tab}`)).toBeVisible();
  // the host that is down also says it has no Tasks: that is not an old host
  await expect(home(page)).not.toContainText("Host này cũ");
  await viewButton(page, "Terminal").click();

  await setFake(page, { hostDown: null, holdHost: true });
  await openHome(page);
  for (const s of ["need", "running", "done"] as const) await expect(section(page, s)).toContainText(READING);
  await expect(row(page, `tab-${tab}`)).toBeVisible();
  await expect(home(page)).not.toContainText("không đọc được");
});

test("AC29: the host reads repeat while Home is shown, one wfrun_get for each running run, and stop on Terminal", async ({ page }) => {
  const ended = run("wr-end", "Đã xong", { state: "done", endedAt: ago(5) });
  await start(page, world({ agentActivity: true, viec: { cards: [card("wi-1", "doing")] }, wfRuns: [run("wr-a", "A"), run("wr-b", "B"), ended] }));
  const gets = async (id: string) => (await callsTo(page, "wfrun_get")).filter((c) => c.args.id === id).length;
  await expect.poll(() => gets("wr-a")).toBeGreaterThan(0);
  await page.clock.runFor(1000);

  const from = await mark(page);
  await page.clock.runFor(30_000);
  const calls = await since(page, from, /./);
  const count = (cmd: string, match: (args: Record<string, any>) => boolean = () => true) => calls.filter((c) => c.cmd === cmd && match(c.args)).length;
  // a read of the host asks `plan_list` twice, once for the proposed ones: 30 s hold two or three periods of 10 s
  const periods = count("plan_list", (a) => !a.state);
  expect(count("plan_list", (a) => a.state === "proposed")).toBe(periods);
  expect(periods).toBeGreaterThanOrEqual(2);
  expect(periods).toBeLessThanOrEqual(3);
  expect(count("task_list")).toBe(2 * periods);
  expect(count("wfrun_list")).toBe(2 * periods);
  // AC237: the pending gates once, and the newest approved gate of each running run's root Task; none for the ended run
  const gateReads = calls.filter((c) => c.cmd === "gate_list").map((c) => c.args);
  expect(gateReads.filter((a) => a.task === undefined)).toEqual(Array(periods).fill({ state: "pending" }));
  for (const task of ["tk-root-wr-a", "tk-root-wr-b"])
    expect(
      gateReads.filter((a) => a.task === task),
      task,
    ).toEqual(Array(periods).fill({ task, state: "approved", limit: 1 }));
  expect(gateReads).toHaveLength(3 * periods);
  expect(count("wfrun_get", (a) => a.id === "wr-a")).toBe(periods);
  expect(count("wfrun_get", (a) => a.id === "wr-b")).toBe(periods);
  expect(await gets("wr-end")).toBe(0);
  // the Việc board keeps its own 5 s: more reads than a 10 s timer gives
  expect(count("host_item_board", (a) => a.args?.status === "doing")).toBeGreaterThan(periods + 1);

  await viewButton(page, "Terminal").click();
  await expect(home(page)).toHaveCount(0);
  const left = await mark(page);
  await page.clock.runFor(30_000);
  expect(
    (await since(page, left, /^(task_list|wfrun_list|wfrun_get|gate_list|plan_list|host_item_board|sandbox_get|host_agent_activity|host_place_list)$/)).map(
      (c) => c.cmd,
    ),
  ).toEqual([]);
  // the app's own poll still ran in that time
  expect((await since(page, left, "api_request_list")).length).toBeGreaterThan(0);
});

test("AC30: an old local host gives the tab rows and one line saying so, with no error", async ({ page }) => {
  await boot(page, { hostOld: true, agents: { 4000: asking("fix login") } });
  const tab = await claudeTab(page);
  const from = await mark(page);
  await openHome(page);
  await expect(hostLine(page, "local")).toContainText("Host này cũ: chỉ thấy phiên terminal");
  await expect(row(page, `tab-${tab}`)).toBeVisible();
  await tick(page);
  await expect(home(page)).not.toContainText("không đọc được");
  await expect(home(page)).not.toContainText("đọc thiếu");
  await expect(home(page)).not.toContainText(PARTLY);
  await expect(home(page).getByRole("alert")).toHaveCount(0);
  expect((await since(page, from, /^(task_list|wfrun_list|wfrun_get|gate_list|plan_list)$/)).map((c) => c.cmd)).toEqual([]);
});

test("AC31: with no Việc on the local host, Việc bị kẹt says so", async ({ page }) => {
  await start(page, { hostWorkflows: true });
  await expect(section(page, "stuck")).toContainText("Host này chưa có Việc");
  await expect(section(page, "stuck")).not.toContainText(EMPTY.stuck);
});

test("AC32: a host whose automatic starts are stopped has a text row under Cần bạn, with Mở and no other button", async ({ page }) => {
  await boot(
    page,
    world({
      hosts: [H1, { id: "h2", name: "build-02", destination: "me@build-02" }],
      automatic: { local: { stopped: true }, h1: { stopped: true }, h2: { stopped: false } },
      remote: { h1: onHost({ tasks: [task("tk-far", "Task của máy build", { observed: "new" })] }), h2: onHost() },
    }),
  );
  await openHome(page);
  const need = section(page, "need");
  for (const [id, name] of [
    ["local", "Máy này"],
    ["h1", "build-01"],
  ]) {
    await expect(need.getByTestId(`home-row-stop-${id}`)).toContainText(name);
    await expect(need.getByTestId(`home-row-stop-${id}`)).toContainText("Host đang dừng việc tự chạy");
  }
  await expect(need.getByTestId("home-row-stop-h2")).toHaveCount(0);
  await expect(need).not.toContainText(EMPTY.need);
  // the banner of the Agents screen has stop and re-arm buttons; Home has neither
  await expect(home(page).getByRole("button")).toHaveCount(2);
  await expect(home(page).getByRole("button", { name: /^Mở( |$)/ })).toHaveCount(2);

  await openButton(need.getByTestId("home-row-stop-h1")).click();
  await expect(layoutButton(page, "Task")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("host-tasks")).toContainText("Task của máy build");
});

test("AC33: markup in a title or in any text of a host shows as written", async ({ page }) => {
  const markup = '<img src=x onerror="window.__xss=1">';
  await start(
    page,
    world({
      hosts: [
        { id: "h1", name: `host ${markup}`, destination: "me@x" },
        { id: "h2", name: "build-02", destination: "me@y" },
      ],
      hostTasks: [task("tk-x", `task ${markup}`, { observed: "running" })],
      wfRuns: [manualRun("wr-x", `run ${markup}`, `stage ${markup}`)],
      api: { tokens: [], requests: [proposal("rq-x", `bot ${markup}`)] },
      viec: { cards: [card("wi-x", "doing", { title: `viec ${markup}`, blocked: true, blockedReason: `reason ${markup}` })] },
      remote: { h1: onHost({ tasks: [task("tk-y", "far", { observed: "running" })] }), h2: onHost() },
      hostFault: { h2: { task_list: { error: `error ${markup}` } } },
    }),
  );
  await expect(row(page, "task-local-tk-x")).toContainText(`task ${markup}`);
  await expect(row(page, "run-local-wr-x")).toContainText(`run ${markup}`);
  await expect(row(page, "run-local-wr-x")).toContainText(`stage ${markup}`);
  await expect(row(page, "request-local-rq-x")).toContainText(`bot ${markup}`);
  await expect(row(page, "viec-wi-x")).toContainText(`viec ${markup}`);
  await expect(row(page, "viec-wi-x")).toContainText(`reason ${markup}`);
  await expect(row(page, "task-h1-tk-y")).toContainText(`host ${markup}`);
  await expect(hostLine(page, "h2")).toContainText(`error ${markup}`);
  await expect(home(page).locator('img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
});

// ---- added by the design

test("AC36: Mở to Agents saves no layout, and the item is not opened again after leaving", async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "list");
    localStorage.setItem("iketerm.tasksLayout", "list");
  });
  await boot(
    page,
    world({
      hostTasks: [task("tk-t", "Đang chạy đó", { observed: "running" })],
      wfRuns: [run("wr-go", "Đang đi")],
      viec: { cards: [card("wi-1", "doing", { title: "Đổi cổng", blocked: true, blockedReason: "x" })] },
    }),
  );
  await claudeTab(page); // the list of Agents needs a session
  const saved = () => page.evaluate(() => [localStorage.getItem("iketerm.agentsLayout"), localStorage.getItem("iketerm.tasksLayout")]);
  for (const [id, item, layout] of [
    ["task-local-tk-t", "task-detail", "Task"],
    ["run-local-wr-go", "run-stage-wr-go-s1", "Quy trình"],
    ["viec-wi-1", "viec-detail", "Việc"],
  ]) {
    await openRow(page, id);
    await expect(page.getByTestId(item)).toBeVisible();
    expect(await saved(), layout).toEqual(["list", "list"]);
    if (item === "viec-detail") await page.keyboard.press("Escape");
    await viewButton(page, "Terminal").click();
    await viewButton(page, "Agents").click();
    await expect(layoutButton(page, "Danh sách")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(item)).toHaveCount(0);
    // picked by hand, the layout opens as usual; a run list may pick a run by itself, so only the other two are checked
    await layoutButton(page, layout).click();
    await page.clock.runFor(2000);
    if (layout !== "Quy trình") await expect(page.getByTestId(item)).toHaveCount(0);
    await layoutButton(page, "Danh sách").click();
    // 4.5.6: a layout pick drops the item too, without leaving Agents
    await openRow(page, id);
    await expect(page.getByTestId(item)).toBeVisible();
    if (item === "viec-detail") await page.keyboard.press("Escape");
    await layoutButton(page, "Danh sách").click();
    await layoutButton(page, layout).click();
    await page.clock.runFor(2000);
    if (layout !== "Quy trình") await expect(page.getByTestId(item)).toHaveCount(0);
    await layoutButton(page, "Danh sách").click();
  }
});

test("AC37: after Mở, no button that approves, rejects or marks a stage done has the focus", async ({ page }) => {
  test.slow();
  await boot(
    page,
    world({
      hostTasks: [task("tk-g", "Cổng đó"), task("tk-p", "Kế hoạch đó")],
      wfRuns: [manualRun("wr-m", "Bước tay đó"), run("wr-g", "Cổng quy trình đó")],
      wfGates: [gate("gt-l", "tk-g"), stageGate("gt-s", "wr-g", "wr-g-s1", "Soát")],
      plans: { local: [plan("pl-l", "tk-p", "proposed")] },
      api: { tokens: [], requests: [proposal("rq-l", "ci-bot")] },
    }),
  );
  const focused = () => page.evaluate(() => (document.activeElement?.tagName === "BUTTON" ? (document.activeElement.textContent ?? "").trim() : ""));
  for (const [id, holder, button] of [
    ["run-local-wr-m", "run-stage-wr-m-s1", "Đã xong"],
    ["run-local-wr-g", "run-stage-wr-g-s1", "Duyệt"],
    ["gate-local-gt-l", "host-gate-gt-l", "Duyệt"],
    ["plan-local-pl-l", "plan-pl-l", "Duyệt"],
    ["request-local-rq-l", "api-request-rq-l", "Duyệt"],
  ]) {
    await openHome(page);
    // by the keyboard: the path on which an Enter could carry to the button that appears
    await openButton(row(page, id)).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(holder).getByRole("button", { name: button, exact: true })).toBeVisible();
    await page.clock.runFor(1000);
    expect(await focused(), id).not.toMatch(/Duyệt|Từ chối|xong/i);
    await page.keyboard.press("Enter");
  }
  for (const cmd of ["gate_decide", "plan_decide", "api_request_approve", "api_request_reject", "wfrun_stage_done"])
    expect(await callsTo(page, cmd), cmd).toEqual([]);
});

test("AC38: a host that answers its Tasks but not another read says which part is missing and shows the rest", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      remote: { h1: onHost({ tasks: [task("tk-far", "Chạy ở máy build", { observed: "running" })] }) },
      hostFault: { h1: { gate_list: { error: "database is locked" } } },
    }),
  );
  const line = hostLine(page, "h1");
  await expect(line).toContainText("build-01: đọc thiếu mục chờ duyệt");
  await expect(line).toContainText("database is locked");
  await expect(row(page, "task-h1-tk-far")).toBeVisible();
  await expect(section(page, "need")).toContainText(PARTLY);
  await expect(section(page, "need")).not.toContainText(EMPTY.need);
  await expect(hostLine(page, "local")).toHaveCount(0);

  const locked = { error: "database is locked" };
  await setFake(page, { hostFault: { h1: { gate_list: locked, plan_list: locked, automatic_get: locked } } });
  await tick(page);
  await expect(line).toContainText("Plan");
  await expect(line).toContainText("công tắc dừng");
  // both gate reads failed: the word is said once
  expect((await line.innerText()).split("mục chờ duyệt")).toHaveLength(2);
  await expect(row(page, "task-h1-tk-far")).toBeVisible();
});

test("AC39: a run whose manual stage waits is one row of Cần bạn, not also of Đang chạy, and Mở opens it", async ({ page }) => {
  await start(page, world({ wfRuns: [manualRun("wr-m", "Kiểm tra bản dịch")] }));
  const waiting = section(page, "need").getByTestId("home-row-run-local-wr-m");
  await expect(waiting).toContainText("Bước tay");
  await expect(waiting).toContainText("Đọc lại");
  await expect(section(page, "need")).not.toContainText(EMPTY.need);
  await expect(rows(section(page, "running"))).toHaveCount(0);

  await setFake(page, { wfGates: [stageGate("gt-s", "wr-m", "wr-m-s1", "Soát")] });
  await tick(page);
  await expect(waiting).toContainText("Cần bạn duyệt giai đoạn: Soát");
  await expect(waiting).toContainText("Bước tay");
  await expect(rows(home(page))).toHaveCount(1);

  await openButton(waiting).click();
  await expect(layoutButton(page, "Quy trình")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("run-stage-wr-m-s1")).toBeVisible();
});

test("AC40: a run with a push gate blocked, failed or unfinished is under Cần bạn, and back in Đang chạy once pushed", async ({ page }) => {
  const push = (id: string, over: Record<string, unknown>, payload: Record<string, unknown>) =>
    stagePushGate({ id: `gt-${id}`, taskId: `tk-root-${id}`, run: id, stage: `${id}-s1`, ...over }, payload);
  const gates = [
    push("wr-fail", { state: "approved" }, { error: "remote rejected" }),
    push("wr-block", {}, { blocked: "the branch moved" }),
    push("wr-going", { state: "approved" }, { pushing: true }),
  ];
  await start(page, world({ wfRuns: [run("wr-fail", "Hỏng"), run("wr-block", "Bị chặn"), run("wr-going", "Đang đẩy")], wfGates: gates }));
  const need = section(page, "need");
  for (const [id, word] of [
    ["wr-fail", "Push chưa xong"],
    ["wr-block", "Push đang bị chặn"],
    ["wr-going", "Host đang push…"],
  ]) {
    await expect(need.getByTestId(`home-row-run-local-${id}`)).toContainText(word);
  }
  await expect(rows(section(page, "running"))).toHaveCount(0);
  await expect(need).not.toContainText(EMPTY.need);

  await setFake(page, { wfGates: [push("wr-fail", { state: "approved" }, { pushed: "abc1234def5678" }), gates[1], gates[2]] });
  await tick(page);
  await expect(section(page, "running").getByTestId("home-row-run-local-wr-fail")).toBeVisible();
  await expect(need.getByTestId("home-row-run-local-wr-fail")).toHaveCount(0);
});

// ---- a push that waits, however old it is (IKE-373)

/** The failed push of the running run `id`, behind 16 gates approved after it. The host lists the newest first. */
const buriedPush = (id: string) => [
  ...Array.from({ length: 16 }, (_, i) => gate(`gt-new-${id}-${i}`, `tk-other-${i}`, { state: "approved" })),
  stagePushGate({ id: `gt-${id}`, taskId: `tk-root-${id}`, run: id, stage: `${id}-s1`, state: "approved" }, { error: "remote rejected" }),
];

test("AC235: a failed push behind 16 newer approved gates is under Cần bạn, on this machine and on a remote host", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      wfRuns: [run("wr-old", "Cũ")],
      wfGates: buriedPush("wr-old"),
      remote: { h1: onHost({ runs: [run("wr-far", "Xa")], gates: buriedPush("wr-far") }) },
    }),
  );
  for (const id of ["local-wr-old", "h1-wr-far"]) await expect(section(page, "need").getByTestId(`home-row-run-${id}`)).toContainText("Push chưa xong");
});

for (const [how, asked] of [
  ["stays shown", 2],
  ["is left", 1],
  ["is hidden", 1],
] as const) {
  test(`AC237: when Home ${how} while the read of a run's push is unanswered, it has asked for ${asked} of the two runs`, async ({ page }) => {
    await boot(page, world({ wfRuns: [run("wr-a", "A"), run("wr-b", "B")] }));
    // the read of one run's gate answers only when the test says so
    await page.evaluate(() => {
      const w = window as any;
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__held = [];
      w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any, options: any) =>
        cmd === "gate_list" && args.task ? new Promise((done) => w.__held.push(() => done([]))) : invoke(cmd, args, options);
    });
    const held = () => page.evaluate(() => (window as any).__held.length);
    await openHome(page);
    await expect.poll(held).toBe(1);
    if (how === "is left") await viewButton(page, "Terminal").click();
    if (how === "is hidden") await visibility(page, true);
    await page.evaluate(() => (window as any).__held[0]());
    await page.clock.runFor(1000);
    await expect.poll(held).toBe(asked);
  });
}

test("AC238: when the read of a run's push fails, Home keeps the push it showed and names the missing part and the error", async ({ page }) => {
  await start(page, world({ wfRuns: [run("wr-old", "Cũ")], wfGates: buriedPush("wr-old") }));
  const push = section(page, "need").getByTestId("home-row-run-local-wr-old");
  await expect(push).toContainText("Push chưa xong");
  await refuseCalls(page, "gate_list", "task", "database is locked");
  await tick(page);
  await expect(hostLine(page, "local")).toContainText("Máy này: đọc thiếu mục chờ duyệt");
  await expect(hostLine(page, "local")).toContainText("database is locked");
  await expect(push).toContainText("Push chưa xong");
  await refuseCalls(page, "gate_list", "task", null);
  await tick(page);
  await expect(hostLine(page, "local")).toHaveCount(0);
  await expect(push).toContainText("Push chưa xong");
});

// ---- the gaps the code review named

/** What Home asks a host for, and the Việc board. */
const HOME_READS = /^(task_list|wfrun_list|wfrun_get|gate_list|plan_list|host_item_board|sandbox_get|host_agent_activity|host_place_list)$/;
const DECIDES = ["gate_decide", "plan_decide", "api_request_approve", "api_request_reject"];
const visibility = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
const inTerminal = (page: Page) => page.evaluate(() => !!document.activeElement?.closest("[data-pane]"));
const typed = async (page: Page, from: number) => (await since(page, from, "pty_write")).map((c) => c.args.data).join("");

test("AC17, AC37: the opened gate, Plan and proposal card is scrolled to and takes the focus itself, on this machine and a remote one", async ({ page }) => {
  test.slow();
  // 30 gates and 30 proposals each, the one asked for last: the card is far below the fold
  const many = Array.from({ length: 30 }, (_, i) => i);
  const held = (tag: string) => ({
    tasks: [...many.map((i) => task(`tk-${tag}-${i}`, `Cổng ${tag} ${i}`)), task(`tk-${tag}-plan`, `Kế hoạch ${tag}`)],
    gates: many.map((i) => gate(`gt-${tag}-${i}`, `tk-${tag}-${i}`)),
    plans: [plan(`pl-${tag}`, `tk-${tag}-plan`, "proposed")],
    requests: many.map((i) => proposal(`rq-${tag}-${i}`, `bot ${tag} ${i}`)),
  });
  const local = held("l");
  const far = held("r");
  await boot(
    page,
    world({
      hosts: [H1],
      hostTasks: local.tasks,
      wfGates: local.gates,
      plans: { local: local.plans, h1: far.plans },
      api: { tokens: [], requests: local.requests },
      remote: { h1: onHost({ tasks: far.tasks, gates: far.gates, requests: far.requests }) },
    }),
  );
  for (const [hostId, tag] of [
    ["local", "l"],
    ["h1", "r"],
  ]) {
    for (const [id, cardId, above] of [
      [`gate-${hostId}-gt-${tag}-29`, `host-gate-gt-${tag}-29`, `host-gate-gt-${tag}-0`],
      [`plan-${hostId}-pl-${tag}`, `plan-pl-${tag}`, `host-gate-gt-${tag}-0`],
      [`request-${hostId}-rq-${tag}-29`, `api-request-rq-${tag}-29`, `api-request-rq-${tag}-0`],
    ]) {
      await openRow(page, id);
      const opened = page.getByTestId(cardId);
      await expect(opened, id).toBeFocused();
      await expect(opened, id).toBeInViewport();
      await expect(page.getByTestId(above), `${id}: the view scrolled`).not.toBeInViewport();
      await page.keyboard.press("Enter");
    }
  }
  for (const cmd of DECIDES) expect(await callsTo(page, cmd), cmd).toEqual([]);
});

test("AC29: a hidden window is read from no more until it is shown again", async ({ page }) => {
  await start(page, world({ agentActivity: true, viec: { cards: [card("wi-1", "doing")] }, wfRuns: [run("wr-a", "A")] }));
  await expect.poll(async () => (await callsTo(page, "wfrun_get")).length).toBeGreaterThan(0);
  await expect.poll(async () => (await callsTo(page, "host_agent_activity")).length).toBeGreaterThan(0);
  await visibility(page, true);
  await page.clock.runFor(1000);
  const from = await mark(page);
  await page.clock.runFor(120_000);
  expect((await since(page, from, HOME_READS)).map((c) => c.cmd)).toEqual([]);
  // the app's own poll ran in that time
  expect((await since(page, from, "api_request_list")).length).toBeGreaterThan(0);
  await visibility(page, false);
  await expect.poll(async () => (await since(page, from, "plan_list")).length).toBeGreaterThan(0);
  await expect.poll(async () => (await since(page, from, "wfrun_get")).length).toBeGreaterThan(0);
});

test("AC29: leaving Home while a read is out, no wfrun_get follows", async ({ page }) => {
  await boot(page, world({ wfRuns: [run("wr-a", "A"), run("wr-b", "B")] }));
  const gets = async (from: number) => (await since(page, from, "wfrun_get")).length;
  // left while the lists are out
  await setFake(page, { hostFault: { local: { task_list: { delayMs: 20_000 } } } } as unknown as Fake);
  let from = await mark(page);
  await openHome(page);
  await expect.poll(async () => (await since(page, from, "task_list")).length).toBe(2);
  await viewButton(page, "Terminal").click();
  await page.clock.runFor(25_000);
  expect(await gets(from)).toBe(0);
  // left while the first `wfrun_get` is out: the second run is not asked for
  await setFake(page, { hostFault: { local: { wfrun_get: { delayMs: 20_000 } } } } as unknown as Fake);
  from = await mark(page);
  await openHome(page);
  await expect.poll(() => gets(from)).toBe(1);
  await viewButton(page, "Terminal").click();
  await page.clock.runFor(25_000);
  expect(await gets(from)).toBe(1);
  // staying, the second one does follow
  from = await mark(page);
  await openHome(page);
  await expect.poll(() => gets(from)).toBe(1);
  await page.clock.runFor(21_000);
  await expect.poll(() => gets(from)).toBe(2);
});

test("AC29: leaving Home and coming back while a host is slow starts no second set of reads beside the first", async ({ page }) => {
  await boot(
    page,
    world({
      hosts: [H1],
      remote: { h1: onHost({ tasks: [task("tk-far", "Chạy ở máy build", { observed: "running" })] }) },
      hostFault: { h1: { task_list: { delayMs: 60_000 } } },
    }),
  );
  // `plan_list` is counted without the read of the proposed ones
  const of = async (cmd: string, hostId?: string) =>
    (await callsTo(page, cmd)).filter((c) => c.args.hostId === hostId && !(cmd === "plan_list" && c.args.state)).length;
  const set = async () => [await of("task_list", "h1"), await of("plan_list", "h1")];
  await openHome(page);
  await expect.poll(set).toEqual([2, 1]);
  const here = await of("plan_list");
  for (let i = 0; i < 3; i++) {
    await viewButton(page, "Terminal").click();
    await expect(home(page)).toHaveCount(0);
    await openHome(page);
    await page.clock.runFor(10_500);
  }
  expect(await set()).toEqual([2, 1]);
  // this machine was read again at each return
  expect(await of("plan_list")).toBeGreaterThanOrEqual(here + 3);
  // and the slow host is not stuck: once its read ends it is read again and shown
  await setFake(page, { hostFault: {} } as unknown as Fake);
  await page.clock.runFor(60_000);
  await expect(row(page, "task-h1-tk-far")).toBeVisible();
});

for (const [hostId, name] of [
  ["local", "Máy này"],
  ["h1", "build-01"],
]) {
  test(`AC38: proposals of ${name} that fail to read are said, with the host's name, and Cần bạn is not called empty`, async ({ page }) => {
    await start(
      page,
      world({
        hosts: [H1],
        api: { tokens: [], requests: [] },
        remote: { h1: onHost() },
        hostFault: { [hostId]: { api_request_list: { error: "connection reset" } } },
      }),
    );
    const need = section(page, "need");
    await expect(hostLine(page, hostId)).toContainText(`${name}: đọc thiếu đề xuất`);
    await expect(hostLine(page, hostId)).toContainText("connection reset");
    await expect(need).toContainText(PARTLY);
    await expect(need).not.toContainText(EMPTY.need);
    // and it goes once the queue is read again
    await setFake(page, { hostFault: {} } as unknown as Fake);
    await tick(page);
    await expect(need).toContainText(EMPTY.need);
    await expect(hostLine(page, hostId)).toHaveCount(0);
  });

  test(`AC38: proposals of ${name} that are never answered name the host, and Cần bạn is not called empty`, async ({ page }) => {
    await start(
      page,
      world({
        hosts: [H1],
        api: { tokens: [], requests: [] },
        remote: { h1: onHost() },
        hostFault: { [hostId]: { api_request_list: { never: true } } },
      }),
    );
    await page.clock.runFor(35_000);
    await expect(hostLine(page, hostId)).toContainText(name);
    await expect(hostLine(page, hostId)).toContainText("host chưa trả lời");
    await expect(section(page, "need")).not.toContainText(EMPTY.need);
  });
}

// what `pty_host.rs` answers for a host with no queue: `lang::tr` words it in the app's language
for (const [lang, message] of [
  ["vi", "host này chưa có hàng chờ đề xuất; dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới"],
  ["en", "this host has no proposal queue yet; stop its terminals and open ikeTerm again to use the new host"],
]) {
  test(`AC38: a host with no proposal queue is not an error (app language ${lang})`, async ({ page }) => {
    const ui = (key: string) => (lang === "en" ? (en as Record<string, string>)[key] : key);
    const none = { api_request_list: { error: message } };
    await page.addInitScript((l) => localStorage.setItem("iketerm.lang", l), lang);
    await boot(page, world({ hosts: [H1], remote: { h1: onHost() }, hostFault: { local: none, h1: none } }));
    await page
      .getByRole("group", { name: ui("Chế độ xem") })
      .getByRole("button", { name: ui("Trang chủ"), exact: true })
      .click();
    await tick(page);
    await expect(section(page, "need")).toContainText(ui(EMPTY.need));
    await expect(hostLine(page, "local")).toHaveCount(0);
    await expect(hostLine(page, "h1")).toHaveCount(0);
    await expect(home(page)).not.toContainText(message);
  });
}

test("AC12: a fenced host whose next read fails no longer says Có hàng rào", async ({ page }) => {
  await start(
    page,
    world({
      hosts: [H1],
      hostTasks: [task("tk-g", "Phát hành")],
      wfGates: [gate("gt-l", "tk-g")],
      remote: { h1: onHost({ tasks: [task("tk-r", "Từ xa")], gates: [gate("gt-r", "tk-r")] }) },
    }),
  );
  const held = [row(page, "gate-local-gt-l"), row(page, "gate-h1-gt-r")];
  for (const r of held) await expect(r).toContainText("Có hàng rào");
  await setFake(page, { hostDown: "không mở được cổng", hostFault: { h1: { "*": { error: "connection reset" } } } } as unknown as Fake);
  await tick(page);
  for (const id of ["local", "h1"]) await expect(hostLine(page, id)).toContainText("không đọc được");
  for (const r of held) {
    await expect(r).toContainText("Chưa đọc được hàng rào");
    await expect(r).not.toContainText("Có hàng rào");
  }
});

test("4.5.3 The view: Tab on Agents never goes into the terminal under it, and Terminal can be typed in again", async ({ page }) => {
  await boot(page, world({ agents: { 4000: asking("fix login") } }));
  const tab = await claudeTab(page);
  await viewButton(page, "Agents").focus();
  await page.keyboard.press("Enter");
  await expect(layoutButton(page, "Danh sách")).toBeVisible();
  const from = await mark(page);
  let inAgents = false;
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await inTerminal(page), `Tab ${i + 1} went into the hidden terminal`).toBe(false);
    inAgents ||= await page.evaluate(() => !!document.activeElement?.closest('[aria-label="Cách xem"]'));
  }
  expect(inAgents, "Tab reaches the Agents view").toBe(true);
  await page.keyboard.type("abc");
  expect(await typed(page, from)).toBe("");

  await viewButton(page, "Terminal").click();
  await page.locator(`[data-pane="${tab}"] .xterm-screen`).click();
  await page.keyboard.type("ok");
  await expect.poll(() => typed(page, from)).toContain("ok");
});

test("AC5, AC21: after the Việc board, Việc bị kẹt reads Đang đọc… until its own read ends, never the empty text", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  // in Chờ xếp, which the board does not read
  await boot(page, world({ viec: { cards: [card("wi-1", "backlog", { title: "Chờ xếp mà bị chặn", blocked: true, blockedReason: "x" })] } }));
  await viewButton(page, "Agents").click();
  await expect(page.getByTestId("viec-view")).toBeVisible();
  await expect.poll(async () => (await callsTo(page, "host_item_board")).length).toBeGreaterThanOrEqual(3);
  await page.clock.runFor(1000);
  await setFake(page, { hostFault: { local: { host_item_board: { delayMs: 5000 } } } } as unknown as Fake);
  // a text shown for one frame counts too
  await page.evaluate((empty) => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="home-stuck"]')?.textContent?.includes(empty)) (window as any).__sawEmpty = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, EMPTY.stuck);
  await openHome(page);
  const stuck = section(page, "stuck");
  await expect(stuck).toContainText(READING);
  await page.clock.runFor(30_000);
  await expect(stuck.getByTestId("home-row-viec-wi-1")).toBeVisible();
  expect(await page.evaluate(() => !!(window as any).__sawEmpty)).toBe(false);
});

test("AC36: a gate or a proposal opened from Home does not take the focus again when its card leaves and comes back", async ({ page }) => {
  const asked = [proposal("rq-r", "bot từ xa")];
  await boot(page, world({ hosts: [H1], remote: { h1: onHost({ tasks: [task("tk-r", "Từ xa")], gates: [gate("gt-r", "tk-r")], requests: asked }) } }));
  await openRow(page, "gate-h1-gt-r");
  const opened = page.getByTestId("host-gate-gt-r");
  await expect(opened).toBeFocused();
  const elsewhere = layoutButton(page, "Task");
  await elsewhere.focus();
  await emit(page, "host-state", { hostId: "h1", state: "lost" });
  await expect(opened).toHaveCount(0);
  await emit(page, "host-state", { hostId: "h1", state: "connected" });
  await expect(opened).toBeVisible();
  await page.clock.runFor(2000);
  await expect(opened).not.toBeFocused();
  await expect(elsewhere).toBeFocused();

  // the same for a proposal: the queue of its host is empty once, then holds it again
  await openRow(page, "request-h1-rq-r");
  const card = page.getByTestId("api-request-rq-r");
  await expect(card).toBeFocused();
  await elsewhere.focus();
  const queue = (list: unknown[]) => page.evaluate((r) => ((window as any).__fake.state.remote.h1.requests = r), list);
  await queue([]);
  await tick(page);
  await expect(card).toHaveCount(0);
  await queue(asked);
  await tick(page);
  await expect(card).toBeVisible();
  await page.clock.runFor(2000);
  await expect(card).not.toBeFocused();
  await expect(elsewhere).toBeFocused();
});

for (const from of ["Trang chủ", "Agents"]) {
  test(`4.5.3 The view: a sidebar tab dragged onto the window while ${from} is shown still opens in the grid`, async ({ page }) => {
    await boot(page, world());
    await claudeTab(page);
    // split: a grid of two panes, the Shell tab of the start not in it
    await page.keyboard.press(`${mod}+d`);
    const panes = page.locator("[data-pane]:visible");
    await expect(panes).toHaveCount(2);
    await viewButton(page, from).click();
    const tabRow = page
      .locator("aside")
      .getByRole("button", { name: /^Shell/ })
      .last();
    const at = (await tabRow.boundingBox())!;
    const grid = (await page.locator("[data-pane-grid]").boundingBox())!;
    await page.mouse.move(at.x + 20, at.y + 10);
    await page.mouse.down();
    await page.mouse.move(grid.x + grid.width / 2, grid.y + 5, { steps: 6 });
    await page.mouse.up();
    await expect(viewButton(page, "Terminal")).toHaveAttribute("aria-pressed", "true");
    await expect(panes).toHaveCount(3);
  });
}

test("Mở on a Task row shows the Task view's error when its list cannot be read", async ({ page }) => {
  await start(page, world({ hostTasks: [task("tk-1", "Phát hành")] }));
  await expect(row(page, "task-local-tk-1")).toBeVisible();
  // Trang chủ has its row; from here the list fails, and `task_get` still answers
  await setFake(page, { hostFault: { local: { task_list: { error: "kho Task không đọc được" } } } });
  await openButton(row(page, "task-local-tk-1")).click();
  // the Task of the row is asked for in the same step that chooses it: the error is looked at after that
  await expect.poll(async () => (await callsTo(page, "task_get")).length).toBeGreaterThan(0);
  await page.clock.runFor(500); // the page's clock is this spec's own
  await expect(page.getByTestId("host-tasks").getByRole("alert").filter({ hasText: "kho Task không đọc được" })).toBeVisible();
});

// ---- V3-3 (IKE-376), docs/v3-home-operations-spec.md 4C.4: folder, Việc and agent names (AC71 to AC75, AC94, AC95). Each rule case by case is `home.check.ts`'s.

const [R1, R2] = [SEED_ROLES[0].id, SEED_ROLES[1].id];
/** Names unlike the Desktop's own copy: what shows is what the host's `role_list` said. */
const HOST_NAMES = [hostRole(R1, { name: "Thợ Một" }), hostRole(R2, { name: "Thợ Hai" })];
/** One Role going on `tasks` (a Task id, or `[task, run]`), host-shaped. */
const going = (role: string, ...tasks: (string | [string, string])[]) => ({
  role,
  now: tasks.length ? "running" : "idle",
  going: tasks.map((t, i) => {
    const [id, run] = typeof t === "string" ? [t, undefined] : t;
    return { execution: `ex-${role}-${i}`, task: id, ...(run ? { run } : {}), startedAt: ago(5), state: "running" };
  }),
});
const live = (id: string, title: string, over: Record<string, unknown> = {}) => task(id, title, { observed: "running", ...over });
/** A card whose newest Lượt giao is `taskId`. */
const given = (id: string, key: string, taskId: string) => ({
  ...card(id, "doing", { key, title: `Việc ${key}` }),
  newest: { task: taskId, state: "running", createdAt: ago(60), execution: null, run: null },
  linked: 1,
});
const named = (page: Page, id: string, part: "folder" | "viec" | "agents") => row(page, id).getByTestId(`home-${part}`);

test("AC71, AC72, AC74: a work row of this machine shows its folder, its Việc and the agents going in it", async ({ page }) => {
  await start(
    page,
    world({
      hostRoles: HOST_NAMES,
      agentActivity: { agents: [going(R1, "tk-a", ["tk-step", "wr-go"]), going(R2, ["tk-step", "wr-go"])] },
      viec: { cards: [given("wi-1", "VIEC-7", "tk-root-wr-go"), given("wi-2", "VIEC-8", "tk-a")] },
      wfRuns: [run("wr-go", "Rà soát hằng đêm")],
      hostTasks: [live("tk-a", "Viết test"), live("tk-root-wr-go", "Gốc quy trình", { cwd: "/r/web" })],
    }),
  );
  await expect(named(page, "task-local-tk-a", "folder")).toHaveText("app");
  await expect(named(page, "task-local-tk-a", "folder")).toHaveAttribute("title", "/r/app");
  await expect(named(page, "task-local-tk-a", "viec")).toHaveText("VIEC-8");
  await expect(named(page, "task-local-tk-a", "agents")).toContainText("Thợ Một");
  await expect(named(page, "task-local-tk-a", "agents")).not.toContainText("Thợ Hai");
  // a run has no repo on its root Task: the folder it runs in
  await expect(named(page, "run-local-wr-go", "folder")).toHaveText("web");
  await expect(named(page, "run-local-wr-go", "viec")).toHaveText("VIEC-7");
  await expect(named(page, "run-local-wr-go", "agents")).toContainText("Thợ Một");
  await expect(named(page, "run-local-wr-go", "agents")).toContainText("Thợ Hai");
});

test("AC73, AC74: a tab, a row of a remote host and a row no agent runs in show no agent and no Việc", async ({ page }) => {
  await boot(
    page,
    world({
      hosts: [H1],
      hostRoles: HOST_NAMES,
      // the same Task id on this machine and on `h1`: the agent and the Việc are of this machine's one
      agentActivity: { agents: [going(R1, "tk-a")] },
      viec: { cards: [given("wi-1", "VIEC-7", "tk-a")] },
      hostTasks: [live("tk-a", "Viết test"), live("tk-none", "Không agent")],
      remote: { h1: onHost({ tasks: [live("tk-a", "Chạy ở máy build")] }) },
      agents: { 4000: agent("busy", "write docs") },
    }),
  );
  const tab = await claudeTab(page);
  await openHome(page);
  await expect(named(page, "task-local-tk-a", "agents")).toContainText("Thợ Một");
  await expect(named(page, "task-local-tk-a", "viec")).toHaveText("VIEC-7");
  for (const id of ["task-h1-tk-a", "task-local-tk-none", `tab-${tab}`]) {
    await expect(row(page, id)).toBeVisible();
    await expect(named(page, id, "agents")).toHaveCount(0);
    await expect(named(page, id, "viec")).toHaveCount(0);
  }
});

test("AC73: on a host without the cap no row shows an agent and the activity is never asked for", async ({ page }) => {
  await start(page, world({ hostRoles: HOST_NAMES, hostTasks: [live("tk-a", "Viết test")] }));
  await expect(named(page, "task-local-tk-a", "folder")).toHaveText("app");
  await tick(page);
  await tick(page);
  await expect(home(page).getByTestId("home-agents")).toHaveCount(0);
  expect(await callsTo(page, "host_agent_activity")).toEqual([]);
  expect(await callsTo(page, "role_list")).toEqual([]);
});

test("AC75: when the activity cannot be read the rows stay without agent names, and Home says so", async ({ page }) => {
  await start(
    page,
    world({
      hostRoles: HOST_NAMES,
      agentActivity: { agents: [going(R1, "tk-a")] },
      agentActivityError: { code: "internal", message: "activity broke" },
      hostTasks: [live("tk-a", "Viết test")],
    }),
  );
  await expect(hostLine(page, "local")).toContainText("Máy này: đọc thiếu agent");
  await expect(hostLine(page, "local")).toContainText("activity broke");
  await expect(row(page, "task-local-tk-a")).toBeVisible();
  await expect(home(page).getByTestId("home-agents")).toHaveCount(0);
  // no row is lost: no section turns into one that was not fully read
  await expect(home(page)).not.toContainText(PARTLY);
  await expect(section(page, "need")).toContainText(EMPTY.need);
  await setFake(page, { agentActivityError: undefined } as unknown as Fake);
  await tick(page);
  await expect(named(page, "task-local-tk-a", "agents")).toContainText("Thợ Một");
  await expect(hostLine(page, "local")).toHaveCount(0);
});

test("AC94: each round asks this machine once for the activity, and never beside a read that is unanswered", async ({ page }) => {
  await start(page, world({ hosts: [H1], agentActivity: true, remote: { h1: onHost() }, hostTasks: [live("tk-a", "Viết test")] }));
  await expect.poll(async () => (await callsTo(page, "host_agent_activity")).length).toBeGreaterThan(0);
  let from = await mark(page);
  await page.clock.runFor(30_000);
  await expect.poll(async () => (await since(page, from, "host_agent_activity")).length).toBeGreaterThanOrEqual(2);
  expect((await since(page, from, "host_agent_activity")).length).toBeLessThanOrEqual(4);
  for (const c of await callsTo(page, "host_agent_activity")) expect(c.args?.hostId).toBeUndefined();
  // no agent is going: the Roles are not asked for
  expect(await callsTo(page, "role_list")).toEqual([]);
  await setFake(page, { hostFault: { local: { host_agent_activity: { never: true } } } } as unknown as Fake);
  from = await mark(page);
  await page.clock.runFor(45_000);
  expect((await since(page, from, "host_agent_activity")).length).toBe(1);
});

test("AC94: the Roles are asked for once, for a going agent only; until they answer the row shows no agent", async ({ page }) => {
  await boot(
    page,
    world({
      hostRoles: HOST_NAMES,
      agentActivity: { agents: [going(R1, "tk-a"), going(R2)] },
      hostTasks: [live("tk-a", "Viết test")],
      hostFault: { local: { role_list: { delayMs: 5_000 } } },
    }),
  );
  const from = await mark(page);
  await openHome(page);
  await expect.poll(async () => (await since(page, from, "role_list")).length).toBe(1);
  await expect(row(page, "task-local-tk-a")).toBeVisible();
  await expect(named(page, "task-local-tk-a", "agents")).toHaveCount(0);
  await page.clock.runFor(6_000);
  await expect(named(page, "task-local-tk-a", "agents")).toContainText("Thợ Một");
  await tick(page);
  await tick(page);
  await tick(page);
  expect((await since(page, from, "role_list")).length).toBe(1);
});

test("AC94: when the Roles are refused the row shows the agent's id", async ({ page }) => {
  await start(
    page,
    world({
      hostRoles: HOST_NAMES,
      agentActivity: { agents: [going(R1, "tk-a")] },
      hostTasks: [live("tk-a", "Viết test")],
      hostFault: { local: { role_list: { error: "không đọc được Role" } } },
    }),
  );
  await expect(named(page, "task-local-tk-a", "agents")).toContainText(R1);
  // the agent stops and goes again: the refused ask is not made a second time
  await setFake(page, { agentActivity: true } as unknown as Fake);
  await tick(page);
  await expect(named(page, "task-local-tk-a", "agents")).toHaveCount(0);
  await setFake(page, { agentActivity: { agents: [going(R1, "tk-a")] } } as unknown as Fake);
  await tick(page);
  await expect(named(page, "task-local-tk-a", "agents")).toContainText(R1);
  expect((await callsTo(page, "role_list")).length).toBe(1);
});

test("AC94: a name the Roles already answered is not asked again; a Role they did not hold is asked for once", async ({ page }) => {
  await start(page, world({ hostRoles: HOST_NAMES, agentActivity: { agents: [going(R1, "tk-a")] }, hostTasks: [live("tk-a", "Viết test")] }));
  const agents = named(page, "task-local-tk-a", "agents");
  await expect(agents).toContainText("Thợ Một");
  await setFake(page, { agentActivity: { agents: [going(R1, "tk-a"), going(R2, "tk-a")] } } as unknown as Fake);
  await tick(page);
  await expect(agents).toContainText("Thợ Hai");
  expect((await callsTo(page, "role_list")).length).toBe(1);
  await setFake(page, { agentActivity: { agents: [going("vai-moi", "tk-a")] } } as unknown as Fake);
  await tick(page);
  await expect(agents).toContainText("vai-moi");
  await tick(page);
  await tick(page);
  expect((await callsTo(page, "role_list")).length).toBe(2);
});

test("AC94: a hidden window asks for no activity until it is shown again", async ({ page }) => {
  await start(page, world({ agentActivity: true, hostTasks: [live("tk-a", "Viết test")] }));
  const count = async () => (await callsTo(page, "host_agent_activity")).length;
  await expect.poll(count).toBeGreaterThan(0);
  await visibility(page, true);
  await page.clock.runFor(1_000);
  const from = await mark(page);
  await page.clock.runFor(60_000);
  expect((await since(page, from, "host_agent_activity")).length).toBe(0);
  await visibility(page, false);
  await page.clock.runFor(10_500);
  await expect.poll(async () => (await since(page, from, "host_agent_activity")).length).toBeGreaterThan(0);
});

test("AC94: when Home closes and Bảng agent opens, no second activity read starts beside the one that is out", async ({ page }) => {
  await boot(
    page,
    boardWorld({ agentActivity: true, hostFault: { local: { host_agent_activity: { delayMs: 40_000 } } } } as unknown as World) as unknown as Record<
      string,
      unknown
    >,
  );
  const count = async () => (await callsTo(page, "host_agent_activity")).length;
  await openHome(page);
  await expect.poll(count).toBe(1);
  await viewButton(page, "Agents").click();
  await boardTab(page).click();
  const activity = page.getByTestId("board-activity").first();
  await expect(activity).toHaveText("Đang đọc…");
  await page.clock.runFor(22_000);
  expect(await count()).toBe(1);
  // the Board gets the answer of the read that Home started
  await page.clock.runFor(20_000);
  await expect(activity).toHaveText("Chưa biết hoạt động");
});

test("AC94: with an activity read that never answers, coming back to Trang chủ or opening Bảng agent sends no second one", async ({ page }) => {
  await boot(
    page,
    boardWorld({
      agentActivity: true,
      hostTasks: [live("tk-a", "Viết test")],
      hostFault: { local: { host_agent_activity: { never: true } } },
    } as unknown as World) as unknown as Record<string, unknown>,
  );
  const count = async () => (await callsTo(page, "host_agent_activity")).length;
  await openHome(page);
  await expect.poll(count).toBe(1);
  await viewButton(page, "Terminal").click();
  await expect(home(page)).toHaveCount(0);
  await openHome(page);
  await expect(row(page, "task-local-tk-a")).toBeVisible();
  await page.clock.runFor(25_000);
  expect(await count()).toBe(1);
  await viewButton(page, "Agents").click();
  await boardTab(page).click();
  await expect(page.getByTestId("board-activity").first()).toHaveText("Đang đọc…");
  await page.clock.runFor(25_000);
  expect(await count()).toBe(1);
});

test("AC95: in English the line about a failed activity read is English", async ({ page }) => {
  const t = (key: string) => (en as Record<string, string>)[key] ?? key;
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(
    page,
    world({ agentActivity: true, agentActivityError: { code: "internal", message: "activity broke" }, hostTasks: [live("tk-a", "Write tests")] }),
  );
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: t("Trang chủ"), exact: true })
    .click();
  await expect(hostLine(page, "local")).toContainText("agents");
  await expect(hostLine(page, "local")).not.toContainText("đọc thiếu");
  await expect(hostLine(page, "local")).not.toContainText("Máy này");
});

// ---- V3-3 (IKE-376), docs/v3-home-operations-spec.md 4C.4: stopping from Trang chủ (AC76 to AC85, AC95; D3 to D5 of 4C.9). What may be stopped and what the question says case
// by case is `home.check.ts`'s. A test that must not let a 10 s round do the work of the press freezes the page's clock.

const stopBtn = (page: Page, id: string) => row(page, id).getByRole("button", { name: /^(Dừng agent|Hủy Task|Hủy lần chạy|Hủy Plan|Hủy lệnh chờ): / });
const question = (page: Page) => page.locator("[data-confirm]");
const answer = (page: Page, word: string) => question(page).getByRole("button", { name: word, exact: true });
const cancels = async (page: Page, from = 0) =>
  (await since(page, from, /^(task_cancel|wfrun_cancel|plan_cancel|host_place_cancel)$/)).map((c) => [c.cmd, c.args]);
/** The Esc presses sent to terminals, as the tab ids. */
const escs = async (page: Page, from: number) => (await since(page, from, "pty_write")).filter((c) => c.args.data === "\x1b").map((c) => c.args.id);
const runningHeading = (page: Page) => section(page, "running").getByRole("heading", { name: "Đang chạy" });
const freeze = (page: Page) => page.clock.pauseAt(new Date(NOW.getTime() + 60_000));

/** One running row of each kind: a Task, a run and a Plan of this machine, and a Task of `h1` with the same id as this machine's. */
const kinds = (over: Record<string, unknown> = {}) =>
  world({
    hosts: [H1],
    wfRuns: [run("wr-a", "Lần chạy A")],
    plans: { local: [plan("pl-a", "tk-pl", "running")] },
    hostTasks: [live("tk-a", "Viết test"), task("tk-pl", "Kế hoạch A"), live("tk-root-wr-a", "Gốc")],
    remote: { h1: onHost({ tasks: [live("tk-a", "Chạy ở máy build")] }) },
    ...over,
  });
/** Row, the button's words, the title and host in the question, what it costs, the one command. */
const STOPS = [
  ["task-local-tk-a", "Hủy Task", "“Viết test” trên Máy này.", "Task sẽ bị hủy và không chạy lại được.", "task_cancel", { id: "tk-a" }],
  [
    "run-local-wr-a",
    "Hủy lần chạy",
    "“Lần chạy A” trên Máy này.",
    "Lần chạy sẽ kết thúc và các bước đang chạy được yêu cầu dừng.",
    "wfrun_cancel",
    { id: "wr-a" },
  ],
  ["plan-local-pl-a", "Hủy Plan", "“Kế hoạch A” trên Máy này.", "Các bước chưa chạy sẽ không chạy; các bước đang chạy bị hủy.", "plan_cancel", { id: "pl-a" }],
  ["task-h1-tk-a", "Hủy Task", "“Chạy ở máy build” trên build-01.", "Task sẽ bị hủy và không chạy lại được.", "task_cancel", { hostId: "h1", id: "tk-a" }],
] as const;
/** Presses the stop button of `id` and answers yes. */
async function confirmStop(page: Page, id: string, word: string) {
  await stopBtn(page, id).click();
  await answer(page, word).click();
}

test("AC76: each running row has one stop button by its kind; no row that waits or has finished has one, and a tab at a permission prompt has none", async ({
  page,
}) => {
  await boot(
    page,
    kinds({
      agents: { 4000: agent("busy", "write docs"), 4001: asking("fix login") },
      wfRuns: [run("wr-a", "Lần chạy A"), manualRun("wr-m", "Chờ người")],
      hostTasks: [
        live("tk-a", "Viết test"),
        task("tk-pl", "Kế hoạch A"),
        live("tk-root-wr-a", "Gốc"),
        task("tk-ok", "Đã xong"),
        task("tk-bad", "Đã lỗi", { observed: "failed" }),
      ],
      wfGates: [gate("gt-1", "tk-ok")],
    }),
  );
  const busy = await claudeTab(page);
  const ask = await claudeTab(page);
  await openHome(page);
  const stops: [string, string][] = [
    [`tab-${busy}`, "Dừng agent: write docs"],
    ["task-local-tk-a", "Hủy Task: Viết test"],
    ["run-local-wr-a", "Hủy lần chạy: Lần chạy A"],
    ["plan-local-pl-a", "Hủy Plan: Kế hoạch A"],
    ["task-h1-tk-a", "Hủy Task: Chạy ở máy build"],
  ];
  const running = section(page, "running");
  await expect(rows(running)).toHaveCount(stops.length);
  for (const [id, label] of stops) {
    await expect(row(page, id).getByRole("button")).toHaveCount(2);
    await expect(stopBtn(page, id)).toHaveAccessibleName(label);
  }
  // the tab that asks for permission is under Cần bạn: "Mở" alone
  await expect(section(page, "need").getByTestId(`home-row-tab-${ask}`).getByRole("button")).toHaveCount(1);
  for (const s of ["need", "done"] as const) {
    await expect(rows(section(page, s)).first()).toBeVisible();
    await expect(section(page, s).getByRole("button", { name: /^(Dừng agent|Hủy)/ })).toHaveCount(0);
  }
  // a narrow window: nothing is hidden
  await page.setViewportSize({ width: 700, height: 800 });
  for (const [id] of stops) {
    for (const button of [openButton(row(page, id)), stopBtn(page, id)]) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
    }
  }
});

test("AC77: Dừng agent sends one Esc with no question, keeps the tab, and is off for 5 seconds, also on Trang chủ opened again", async ({ page }) => {
  await boot(page, world({ agents: { 4000: agent("busy", "write docs") } }));
  const tab = await claudeTab(page);
  await openHome(page);
  const stop = stopBtn(page, `tab-${tab}`);
  await expect(stop).toBeEnabled();
  await freeze(page);
  const from = await mark(page);
  await stop.click();
  await expect(page.getByText("Đã dừng write docs")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  await expect(stop).toBeDisabled();
  await viewButton(page, "Terminal").click();
  await openHome(page);
  await expect(stop).toBeDisabled();
  await stop.evaluate((b: HTMLElement) => b.click());
  await page.clock.runFor(4_000);
  await expect(stop).toBeDisabled();
  await page.clock.runFor(1_500);
  await expect(stop).toBeEnabled();
  expect(await escs(page, from)).toEqual([tab]);
  expect(await since(page, from, "pty_kill")).toEqual([]);
  await expect(page.getByRole("button", { name: "Tiếp tục" })).toHaveCount(0);
  // the row leaves once the agent is no longer busy, also with a background command that goes on
  await setFake(page, { agents: { 4000: agent("shell", "write docs") } } as unknown as Fake);
  await page.clock.runFor(4_000);
  await expect(row(page, `tab-${tab}`)).toHaveCount(0);
});

test("AC77: when the terminal does not take the Esc, the error shows and nothing says it stopped", async ({ page }) => {
  await boot(page, world({ agents: { 4000: agent("busy", "write docs") } }));
  const tab = await claudeTab(page);
  await openHome(page);
  await expect(stopBtn(page, `tab-${tab}`)).toBeEnabled();
  await setFake(page, { hostFault: { local: { pty_write: { error: "terminal gone" } } } } as unknown as Fake);
  await stopBtn(page, `tab-${tab}`).click();
  await expect(page.getByText("terminal gone")).toBeVisible();
  await expect(page.getByText("Đã dừng write docs")).toHaveCount(0);
});

for (const [id, word, what, cost] of STOPS) {
  test(`AC78, AC79, AC85: the question of ${id} names the title and the host; Không, Enter, Esc and a click outside send nothing and give the focus back`, async ({
    page,
  }) => {
    await start(page, kinds());
    await expect(stopBtn(page, id)).toBeVisible();
    const from = await mark(page);
    for (const close of ["Không", "Enter", "Escape", "outside"]) {
      await stopBtn(page, id).click();
      await expect(page.getByRole("dialog", { name: word })).toBeVisible();
      expect(await question(page).locator('[data-slot="dialog-description"]').textContent()).toBe(`${what}\n${cost}`);
      await expect(question(page).getByRole("button")).toHaveText(["Không", word]);
      await expect(answer(page, "Không")).toBeFocused();
      if (close === "Không") await answer(page, "Không").click();
      else if (close === "outside") {
        // Radix starts to listen for a press outside in a setTimeout(0) after the dialog opens, and that timer is the fake clock's: let it fire
        await page.clock.runFor(1);
        await page.mouse.click(5, 5);
      } else await page.keyboard.press(close);
      await expect(question(page), close).toHaveCount(0);
      await expect(stopBtn(page, id)).toBeFocused();
      await expect(stopBtn(page, id)).toBeEnabled();
    }
    expect(await cancels(page, from)).toEqual([]);
  });
}

test("AC78: a title with line breaks and control characters is one line of at most 120 characters in the question", async ({ page }) => {
  const title = `Sửa lỗi\n\r\n\t\u0007\u202E\u200Bđăng nhập\u2028${"x".repeat(200)}`;
  await start(page, world({ hostTasks: [live("tk-a", title)] }));
  await stopBtn(page, "task-local-tk-a").click();
  const said = await question(page).locator('[data-slot="dialog-description"]').textContent();
  expect(said).toBe(`“Sửa lỗi đăng nhập ${"x".repeat(102)}…” trên Máy này.\nTask sẽ bị hủy và không chạy lại được.`);
});

for (const [id, word, , , cmd, args] of STOPS) {
  test(`AC80, AC83: yes on ${id} sends one ${cmd} with the id and host of the row, and the row is gone without waiting for the next round`, async ({
    page,
  }) => {
    await start(page, kinds());
    await expect(stopBtn(page, id)).toBeVisible();
    await freeze(page);
    const from = await mark(page);
    await confirmStop(page, id, word);
    // the clock does not move: only the read that follows the answer can take the row away
    await expect(section(page, "running").getByTestId(`home-row-${id}`)).toHaveCount(0);
    expect(await cancels(page, from)).toEqual([[cmd, args]]);
    // a Task is read again, running ones only, before its cancel
    if (cmd === "task_cancel") {
      const first = (await since(page, from, /^(task_list|task_cancel)$/))[0];
      expect([first.cmd, first.args]).toEqual(["task_list", { ...("hostId" in args ? { hostId: args.hostId } : {}), observed: "running", limit: 200 }]);
    }
  });
}

test("AC80, AC83: the button is off while the cancel is out and until the read after it ends", async ({ page }) => {
  await start(page, kinds({ hostFault: {} }));
  const stop = stopBtn(page, "run-local-wr-a");
  await expect(stop).toBeVisible();
  await freeze(page);
  await setFake(page, { hostFault: { local: { wfrun_cancel: { delayMs: 2_000 }, wfrun_list: { delayMs: 3_000 } } } } as unknown as Fake);
  const from = await mark(page);
  await confirmStop(page, "run-local-wr-a", "Hủy lần chạy");
  await expect.poll(async () => (await cancels(page, from)).length).toBe(1);
  await expect(stop).toBeDisabled();
  await page.clock.runFor(2_100);
  // answered, and the read after it is out
  await expect(stop).toBeDisabled();
  await setFake(page, { hostFault: {} } as unknown as Fake);
  await page.clock.runFor(20_000);
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  expect((await cancels(page, from)).length).toBe(1);
});

test("AC83: a read already out when the cancel answers is waited for, and one more read of the host starts when it ends", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "run-local-wr-a")).toBeVisible();
  await freeze(page);
  await setFake(page, { hostFault: { local: { plan_list: { delayMs: 25_000 } } } } as unknown as Fake);
  const held = await mark(page);
  // to the start of the next round, in small steps: its `plan_list` stays out for 25 s
  for (let i = 0; i < 40 && !(await since(page, held, "plan_list")).length; i++) await page.clock.runFor(500);
  expect((await since(page, held, "plan_list")).length).toBeGreaterThan(0);
  await setFake(page, { hostFault: {} } as unknown as Fake);
  await confirmStop(page, "run-local-wr-a", "Hủy lần chạy");
  await expect.poll(async () => (await cancels(page, held)).length).toBe(1);
  const after = await mark(page);
  await expect(stopBtn(page, "run-local-wr-a")).toBeDisabled();
  expect(await since(page, after, "wfrun_list")).toEqual([]);
  // past the held read, before the round after it
  await page.clock.runFor(25_500);
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  expect((await since(page, after, "wfrun_list")).length).toBeGreaterThan(0);
});

test("AC80: two presses before the page draws again make one question; yes pressed twice sends one command", async ({ page }) => {
  await start(page, kinds());
  const stop = stopBtn(page, "task-local-tk-a");
  await expect(stop).toBeVisible();
  const from = await mark(page);
  await stop.evaluate((b: HTMLElement) => (b.click(), b.click()));
  await expect(question(page)).toHaveCount(1);
  await answer(page, "Hủy Task").evaluate((b: HTMLElement) => (b.click(), b.click()));
  await expect(row(page, "task-local-tk-a")).toHaveCount(0);
  await tick(page);
  expect(await cancels(page, from)).toEqual([["task_cancel", { id: "tk-a" }]]);
});

test("AC77: a double press of Dừng agent, and Enter held down on it, send one Esc", async ({ page }) => {
  await boot(page, world({ agents: { 4000: agent("busy", "write docs"), 4001: agent("busy", "csv job") } }));
  const one = await claudeTab(page);
  const two = await claudeTab(page);
  await openHome(page);
  await expect(stopBtn(page, `tab-${two}`)).toBeEnabled();
  let from = await mark(page);
  await stopBtn(page, `tab-${one}`).evaluate((b: HTMLElement) => (b.click(), b.click()));
  await expect(stopBtn(page, `tab-${one}`)).toBeDisabled();
  expect(await escs(page, from)).toEqual([one]);
  from = await mark(page);
  await stopBtn(page, `tab-${two}`).focus();
  // a key held down: each further `down` is a repeat
  for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(stopBtn(page, `tab-${two}`)).toBeDisabled();
  expect(await escs(page, from)).toEqual([two]);
});

test("AC79, AC80: Enter held down on a stop button cancels nothing; held on yes it sends one command", async ({ page }) => {
  await start(page, kinds());
  const stop = stopBtn(page, "run-local-wr-a");
  await expect(stop).toBeVisible();
  const from = await mark(page);
  // how many times a question is put on screen
  await page.evaluate(() => {
    (window as any).__asked = 0;
    new MutationObserver((list) => {
      for (const m of list)
        for (const n of m.addedNodes) if (n instanceof Element && (n.matches("[data-confirm]") || n.querySelector("[data-confirm]"))) (window as any).__asked++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const asked = () => page.evaluate(() => (window as any).__asked as number);
  await stop.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await asked()).toBe(1);
  expect(await cancels(page, from)).toEqual([]);
  if (await question(page).count()) await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await stop.click();
  await answer(page, "Hủy lần chạy").focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  await tick(page);
  expect(await cancels(page, from)).toEqual([["wfrun_cancel", { id: "wr-a" }]]);
});

test("AC80, AC82, AC85: a run that left while the question was open is cancelled by the id of the press; the host's words show and no other row is touched", async ({
  page,
}) => {
  await start(page, kinds());
  await expect(stopBtn(page, "run-local-wr-a")).toBeVisible();
  const from = await mark(page);
  await stopBtn(page, "run-local-wr-a").click();
  // under the open question the run ends and another one takes its place
  await setFake(page, { wfRuns: [run("wr-new", "Mới hơn"), run("wr-a", "Lần chạy A", { state: "done", endedAt: ago(0) })] } as unknown as Fake);
  await tick(page);
  await expect(page.getByTestId("home-row-run-local-wr-new")).toHaveCount(1);
  expect(await question(page).locator('[data-slot="dialog-description"]').textContent()).toContain("“Lần chạy A” trên Máy này.");
  await answer(page, "Hủy lần chạy").click();
  await expect(page.getByText("Không dừng được Lần chạy A: run wr-a has ended already (done)")).toBeVisible();
  expect(await cancels(page, from)).toEqual([["wfrun_cancel", { id: "wr-a" }]]);
  await expect(stopBtn(page, "run-local-wr-new")).toBeEnabled();
  await expect(runningHeading(page)).toBeFocused();
});

test("AC81: a Task that ended while the question was open is not cancelled, and the app says so", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "task-local-tk-a")).toBeVisible();
  const from = await mark(page);
  await stopBtn(page, "task-local-tk-a").click();
  await setFake(page, { hostTasks: [task("tk-a", "Viết test")] } as unknown as Fake);
  await answer(page, "Hủy Task").click();
  await expect(page.getByText("Task đã kết thúc, không hủy")).toBeVisible();
  expect(await cancels(page, from)).toEqual([]);
  await expect(section(page, "running").getByTestId("home-row-task-local-tk-a")).toHaveCount(0);
});

test("AC81: when the read before the cancel fails nothing is sent and the error shows", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "task-local-tk-a")).toBeVisible();
  const from = await mark(page);
  await stopBtn(page, "task-local-tk-a").click();
  await setFake(page, { hostFault: { local: { task_list: { error: "hết thời gian chờ" } } } } as unknown as Fake);
  await answer(page, "Hủy Task").click();
  await expect(page.getByText("Không dừng được Viết test: hết thời gian chờ")).toBeVisible();
  expect(await cancels(page, from)).toEqual([]);
});

test("AC82, AC85: a refused stop shows the host's words, and the row that is still there keeps its button and the focus", async ({ page }) => {
  const words = "Task này đã kết thúc thành công nên không hủy được";
  await start(page, kinds({ cancelError: words }));
  const stop = stopBtn(page, "task-local-tk-a");
  await expect(stop).toBeVisible();
  const from = await mark(page);
  await confirmStop(page, "task-local-tk-a", "Hủy Task");
  await expect(page.getByText(`Không dừng được Viết test: ${words}`)).toBeVisible();
  expect((await cancels(page, from)).length).toBe(1);
  await expect(stop).toBeEnabled();
  await expect(stop).toBeFocused();
});

test("AC80: a remote host disconnected while the question was open gets nothing, and Trang chủ does not connect it", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "task-h1-tk-a")).toBeVisible();
  await freeze(page);
  await stopBtn(page, "task-h1-tk-a").click();
  await setFake(page, { hostConn: { h1: { state: "disconnected" } } } as unknown as Fake);
  const from = await mark(page);
  await answer(page, "Hủy Task").click();
  await expect(page.getByText("build-01: chưa nối")).toBeVisible();
  await tick(page);
  expect((await since(page, from, /.*/)).filter((c) => c.args?.hostId === "h1" || c.cmd === "host_connect").map((c) => c.cmd)).toEqual([]);
});

test("AC84: the rows of a host whose last read failed have no stop button", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "task-h1-tk-a")).toBeVisible();
  await setFake(page, { hostFault: { h1: { task_list: { error: "hết thời gian chờ" } } } } as unknown as Fake);
  await tick(page);
  await expect(hostLine(page, "h1")).toContainText("hết thời gian chờ");
  await expect(row(page, "task-h1-tk-a")).toBeVisible();
  await expect(stopBtn(page, "task-h1-tk-a")).toHaveCount(0);
  await expect(stopBtn(page, "task-local-tk-a")).toBeVisible();
});

test("AC85: with the keyboard alone each stop button is reached and pressed, and after the row has gone the focus is on Đang chạy", async ({ page }) => {
  await boot(page, kinds({ agents: { 4000: agent("busy", "write docs") } }));
  const tab = await claudeTab(page);
  await openHome(page);
  await expect(stopBtn(page, "task-h1-tk-a")).toBeVisible();
  for (const id of [`tab-${tab}`, "task-local-tk-a", "run-local-wr-a", "plan-local-pl-a", "task-h1-tk-a"]) {
    await openButton(row(page, id)).focus();
    await page.keyboard.press("Tab");
    await expect(stopBtn(page, id)).toBeFocused();
  }
  let from = await mark(page);
  await openButton(row(page, `tab-${tab}`)).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(stopBtn(page, `tab-${tab}`)).toBeDisabled();
  expect(await escs(page, from)).toEqual([tab]);
  from = await mark(page);
  await openButton(row(page, "run-local-wr-a")).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(answer(page, "Không")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(answer(page, "Hủy lần chạy")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  await expect(runningHeading(page)).toBeFocused();
  expect(await cancels(page, from)).toEqual([["wfrun_cancel", { id: "wr-a" }]]);
});

test("AC85: a focus the user moved while the cancel was out is left alone", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "run-local-wr-a")).toBeVisible();
  await setFake(page, { hostFault: { local: { wfrun_cancel: { delayMs: 2_000 } } } } as unknown as Fake);
  await confirmStop(page, "run-local-wr-a", "Hủy lần chạy");
  const other = openButton(row(page, "plan-local-pl-a"));
  await expect(question(page)).toHaveCount(0);
  await other.focus();
  await page.clock.runFor(3_000);
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  await expect(other).toBeFocused();
});

test("AC95: in English the stop buttons and the question are English", async ({ page }) => {
  const t = (key: string) => (en as Record<string, string>)[key] ?? key;
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(page, kinds());
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: t("Trang chủ"), exact: true })
    .click();
  for (const [id, label] of [
    ["task-local-tk-a", "Cancel Task: Viết test"],
    ["run-local-wr-a", "Cancel run: Lần chạy A"],
    ["plan-local-pl-a", "Cancel Plan: Kế hoạch A"],
  ])
    await expect(row(page, id).getByRole("button", { name: label, exact: true })).toBeVisible();
  await row(page, "task-local-tk-a").getByRole("button", { name: "Cancel Task: Viết test", exact: true }).click();
  expect(await question(page).locator('[data-slot="dialog-description"]').textContent()).toBe(
    "“Viết test” on This machine.\nThe task is cancelled and cannot be run again.",
  );
  await expect(question(page).getByRole("button")).toHaveText([t("Không"), "Cancel Task"]);
});

test("AC77, AC85: after the 5 seconds a button pressed with the mouse does not take the focus; one pressed with the keyboard takes it back without scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await boot(page, world({ agents: { 4000: agent("busy", "write docs") }, hostTasks: Array.from({ length: 20 }, (_, i) => live(`tk-${i}`, `Chạy ${i}`)) }));
  const tab = await claudeTab(page);
  await openHome(page);
  const stop = stopBtn(page, `tab-${tab}`);
  await expect(stop).toBeEnabled();
  await expect(row(page, "task-local-tk-19")).toBeAttached();
  await freeze(page);
  await openButton(row(page, "task-local-tk-0")).focus();
  await stop.click();
  await expect(stop).toBeDisabled();
  await page.clock.runFor(5_500);
  await expect(stop).toBeEnabled();
  await expect(stop).not.toBeFocused();

  await openButton(row(page, `tab-${tab}`)).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(stop).toBeDisabled();
  // the owner reads further down while the button is off
  const top = await home(page).evaluate((h) => ((h.scrollTop = h.scrollHeight), h.scrollTop));
  expect(top).toBeGreaterThan(0);
  await page.clock.runFor(5_500);
  await expect(stop).toBeFocused();
  expect(await home(page).evaluate((h) => h.scrollTop)).toBe(top);

  // pressed with the keyboard, then Trang chủ left and opened again: the focus is not taken
  await openButton(row(page, `tab-${tab}`)).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(stop).toBeDisabled();
  await viewButton(page, "Terminal").click();
  await openHome(page);
  await expect(stop).toBeDisabled();
  await page.clock.runFor(5_500);
  await expect(stop).toBeEnabled();
  await expect(stop).not.toBeFocused();
});

test("AC80, AC83: two stops on one host: each row stays off until the read after its own cancel ends", async ({ page }) => {
  await start(page, kinds({ cancelError: "host từ chối" }));
  const other = stopBtn(page, "task-local-tk-a");
  await expect(other).toBeVisible();
  await freeze(page);
  // reads take 4 s; the cancel of the Task answers, refused, after 2 s, so while the read after the run's cancel is out
  await setFake(page, { hostFault: { local: { gate_list: { delayMs: 4_000 }, task_cancel: { delayMs: 2_000 } } } } as unknown as Fake);
  const from = await mark(page);
  await confirmStop(page, "run-local-wr-a", "Hủy lần chạy");
  await expect.poll(async () => (await cancels(page, from)).length).toBe(1);
  await confirmStop(page, "task-local-tk-a", "Hủy Task");
  await expect.poll(async () => (await cancels(page, from)).length).toBe(2);
  await page.clock.runFor(5_000);
  // the first read has ended: the run has gone, the Task's row waits for the read after its own answer
  await expect(row(page, "run-local-wr-a")).toHaveCount(0);
  await expect(other).toBeDisabled();
  await setFake(page, { hostFault: {} } as unknown as Fake);
  await page.clock.runFor(20_000);
  await expect(other).toBeEnabled();
});

test("AC80: a remote host disconnected while the read after a stop waits is not read, so not connected again", async ({ page }) => {
  await start(page, kinds());
  await expect(stopBtn(page, "task-h1-tk-a")).toBeVisible();
  await freeze(page);
  await setFake(page, { hostFault: { h1: { gate_list: { delayMs: 8_000 } } } } as unknown as Fake);
  const held = await mark(page);
  const h1Since = async (from: number) => (await since(page, from, /.*/)).filter((c) => c.args?.hostId === "h1" || c.cmd === "host_connect").map((c) => c.cmd);
  // to the start of the next round: its read of `h1` stays out for 8 s, less than a round
  for (let i = 0; i < 40 && !(await h1Since(held)).length; i++) await page.clock.runFor(500);
  expect(await h1Since(held)).toContain("gate_list");
  await setFake(page, { hostFault: {} } as unknown as Fake);
  const press = await mark(page);
  await confirmStop(page, "task-h1-tk-a", "Hủy Task");
  await expect.poll(async () => (await cancels(page, press)).length).toBe(1);
  await setFake(page, { hostConn: { h1: { state: "disconnected" } } } as unknown as Fake);
  const gone = await mark(page);
  // past the held read, before the next round would take `h1` off the list
  await page.clock.runFor(8_500);
  expect(await h1Since(gone)).toEqual([]);
});

test("AC80: a remote host found disconnected by a stop is not read by the next round when that round cannot ask which hosts are connected", async ({
  page,
}) => {
  await start(page, kinds());
  const stop = stopBtn(page, "task-h1-tk-a");
  await expect(stop).toBeVisible();
  await freeze(page);
  await stop.click();
  await setFake(page, { hostConn: { h1: { state: "disconnected" } } } as unknown as Fake);
  await answer(page, "Hủy Task").click();
  await expect(page.getByText("build-01: chưa nối")).toBeVisible();
  // the read after the stop has ended
  await expect(stop).toBeEnabled();
  await setFake(page, { hostFault: { local: { hosts_connected: { error: "không hỏi được" } } } } as unknown as Fake);
  const from = await mark(page);
  await tick(page);
  const reads = await since(page, from, HOME_READS);
  // the round ran: this machine was read
  expect(reads.filter((c) => !c.args?.hostId).length).toBeGreaterThan(0);
  expect(reads.filter((c) => c.args?.hostId === "h1").map((c) => c.cmd)).toEqual([]);
});

test("AC82: a refusal with line breaks and bidirectional characters is one line in the toast, whole", async ({ page }) => {
  const tail = "và phần cuối ".repeat(20);
  await start(page, kinds({ cancelError: `Dòng một\nDòng hai\r\n\u202Eđảo ngược\u2066 ${tail}hết` }));
  await expect(stopBtn(page, "task-local-tk-a")).toBeVisible();
  await confirmStop(page, "task-local-tk-a", "Hủy Task");
  const said = page.getByRole("alert").filter({ hasText: "Không dừng được" }).locator("p");
  await expect(said).toBeVisible();
  expect(await said.textContent()).toBe(`Không dừng được Viết test: Dòng một Dòng hai đảo ngược ${tail}hết`);
  expect(await said.evaluate((p) => p.scrollHeight - p.clientHeight)).toBeLessThanOrEqual(1);
});

// ---- IKE-384: a long title stays inside its section

const longTitle = (what: string) => `${what} ${"tiêu đề rất dài của một việc cần làm ".repeat(8)}`.slice(0, 200);

for (const width of [1280, 700]) {
  test(`at ${width} px a title of 200 characters leaves its row, "Mở" and the stop button inside their section, in every section`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await boot(
      page,
      world({
        agents: { 4000: agent("busy", longTitle("Tab đang chạy")), 4001: asking(longTitle("Tab đang hỏi")) },
        hostTasks: [
          live("tk-run", longTitle("Task đang chạy")),
          task("tk-gate", longTitle("Task chờ duyệt")),
          task("tk-done", longTitle("Task đã xong"), { updatedAt: ago(5) }),
        ],
        wfGates: [gate("gt-long", "tk-gate")],
        viec: { cards: [card("wi-long", "doing", { title: longTitle("Việc bị kẹt"), blocked: true, blockedReason: longTitle("vì") })] },
      }),
    );
    const busy = await claudeTab(page);
    const ask = await claudeTab(page);
    await openHome(page);
    const ROWS: [Section, string, boolean][] = [
      ["need", "gate-local-gt-long", false],
      ["need", `tab-${ask}`, false],
      ["running", `tab-${busy}`, true],
      ["running", "task-local-tk-run", true],
      ["stuck", "viec-wi-long", false],
      ["done", "task-local-tk-done", false],
    ];
    for (const [, id] of ROWS) await expect(row(page, id)).toBeVisible();
    // what sticks out, after the layout has settled: the section past the window, the row past its section, a button past its row
    const outside = () =>
      page.evaluate((list) => {
        const out: string[] = [];
        for (const [section, id] of list) {
          const s = document.querySelector(`[data-testid="home-${section}"]`)!.getBoundingClientRect();
          const el = document.querySelector(`[data-testid="home-row-${id}"]`)!;
          const r = el.getBoundingClientRect();
          if (s.left < -1 || s.right > innerWidth + 1) out.push(`${section}: section ${Math.round(s.left)}..${Math.round(s.right)} of ${innerWidth}`);
          if (r.left < s.left - 1 || r.right > s.right + 1) out.push(`${id}: row ${Math.round(r.right)} past section ${Math.round(s.right)}`);
          for (const b of el.querySelectorAll("button")) {
            const c = b.getBoundingClientRect();
            if (!c.width || c.left < r.left - 1 || c.right > r.right + 1)
              out.push(`${id}: button ${b.textContent} ${Math.round(c.right)} past row ${Math.round(r.right)}`);
          }
        }
        return out;
      }, ROWS);
    await expect.poll(outside).toEqual([]);
    for (const [, id, stops] of ROWS) {
      // `trial` checks that the press would reach the button, and presses nothing
      await openButton(row(page, id)).click({ trial: true });
      if (stops) await stopBtn(page, id).click({ trial: true });
    }
  });
}

for (const width of [1280, 700]) {
  test(`at ${width} px one long word in a host's line wraps there and does not widen the pane`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await boot(
      page,
      world({
        hostTasks: [live("tk-run", "Task đang chạy")],
        agentActivity: true,
        agentActivityError: { code: "internal", message: "x".repeat(300) },
      }),
    );
    await openHome(page);
    await expect(hostLine(page, "local")).toContainText("x".repeat(300));
    await expect(row(page, "task-local-tk-run")).toBeVisible();
    // the pane does not scroll sideways, and the line and the row end inside it
    await expect
      .poll(() =>
        home(page).evaluate((pane) => {
          const right = pane.getBoundingClientRect().right;
          const past = [...pane.querySelectorAll('[data-testid^="home-host-"], [data-testid^="home-row-"]')].filter(
            (e) => e.getBoundingClientRect().right > right + 1,
          );
          return { sideways: pane.scrollWidth > pane.clientWidth + 1, past: past.map((e) => e.getAttribute("data-testid")) };
        }),
      )
      .toEqual({ sideways: false, past: [] });
  });
}

// ---- V3-5: what waits for a place, and what was dropped (docs/v3-home-operations-spec.md 4E, AC148 to AC162)

const waitFor = (taskId: string, request: string, minutes = 5, over: Record<string, unknown> = {}) => ({
  task: taskId,
  request,
  askedAt: ago(minutes),
  ...over,
});
const places = (over: Record<string, unknown> = {}) => ({ limit: 2, going: 2, waiting: [], removed: [], ...over });
const waitBtn = (page: Page, id: string) => row(page, id).getByRole("button", { name: /^Hủy lệnh chờ: / });
const listReads = async (page: Page, from: number, host: string) =>
  (await since(page, from, "host_place_list")).filter((c) => (c.args?.hostId ?? "local") === host).length;
const DROP_LINE = "Lệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên.";
const GONE = "Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ";

/** One Task running and one waiting on this machine, one waiting on `h1` with the same request id. */
const queued = (over: Record<string, unknown> = {}) =>
  world({
    hosts: [H1],
    hostTasks: [live("tk-run", "Đang chạy đó"), task("tk-w", "Chờ ở máy này", { observed: "failed", updatedAt: ago(30) })],
    places: {
      local: places({ waiting: [waitFor("tk-w", "rq-1", 5)] }),
      h1: places({ limit: 1, going: 1, waiting: [waitFor("tk-w", "rq-1", 20)] }),
    },
    remote: { h1: onHost({ tasks: [task("tk-w", "Chờ ở máy build", { observed: "new" })] }) },
    ...over,
  });

test("AC148, AC150: a waiting start is a row of Đang chạy after the running ones, oldest first, and of no other section; a line says how full each host is", async ({
  page,
}) => {
  await start(page, queued());
  const running = section(page, "running");
  // the badge says it, once: no note repeats it
  await expect(row(page, "wait-local-rq-1").locator('[data-slot="badge"]', { hasText: "Chờ chỗ chạy" })).toHaveCount(1);
  await expect(row(page, "wait-local-rq-1").getByText("Chờ chỗ chạy")).toHaveCount(1);
  await expect(row(page, "wait-local-rq-1")).toContainText("Chờ ở máy này");
  await expect(row(page, "wait-local-rq-1")).toContainText("Máy này");
  await expect(row(page, "wait-h1-rq-1")).toContainText("build-01");
  await expect.poll(() => rowIds(running)).toEqual(["task-local-tk-run", "wait-h1-rq-1", "wait-local-rq-1"]);
  await expect(openButton(row(page, "wait-local-rq-1"))).toBeVisible();
  // its Task failed before: it waits again, so it is neither finished nor a Việc that is stuck
  await expect(row(page, "task-local-tk-w")).toHaveCount(0);
  await expect(running).toContainText("Máy này: đang chạy 2/2 lần chạy không giao diện");
  await expect(running).toContainText("build-01: đang chạy 1/1 lần chạy không giao diện");
});

test("AC148, AC150: a waiting Task that was not read shows its id, and with no limit set the line says only what goes", async ({ page }) => {
  await start(page, world({ places: { local: { going: 3, waiting: [waitFor("tk-unread", "rq-9")], removed: [] } } }));
  await expect(row(page, "wait-local-rq-9")).toContainText("tk-unread");
  await expect(section(page, "running")).toContainText("Máy này: đang chạy 3 lần chạy không giao diện");
});

test("AC149: a run and a Plan whose next step waits say so, and the step has no row", async ({ page }) => {
  await start(
    page,
    world({
      wfRuns: [run("wr-a", "Lần chạy A")],
      plans: { local: [plan("pl-a", "tk-pl", "running")] },
      hostTasks: [task("tk-pl", "Kế hoạch A"), live("tk-root-wr-a", "Gốc")],
      places: {
        local: places({
          waiting: [
            { task: "tk-step-run", run: "wr-a", askedAt: ago(3) },
            { task: "tk-step-plan", plan: "pl-a", askedAt: ago(2) },
          ],
        }),
      },
    }),
  );
  await expect(row(page, "run-local-wr-a")).toContainText("bước tiếp chờ chỗ chạy");
  await expect(row(page, "plan-local-pl-a")).toContainText("bước tiếp chờ chỗ chạy");
  await expect.poll(() => rowIds(section(page, "running"))).toHaveLength(2);
  await expect(section(page, "running")).toContainText("Máy này: đang chạy 2/2 lần chạy không giao diện");
});

test("AC151, AC160: Hủy lệnh chờ is a waiting row's one stop; it asks by title and host, sends nothing on no, and one cancel with that host on yes", async ({
  page,
}) => {
  await start(page, queued());
  await expect(waitBtn(page, "wait-h1-rq-1")).toBeVisible();
  await expect(stopBtn(page, "wait-h1-rq-1")).toHaveCount(1);
  const from = await mark(page);
  for (const close of ["Không", "Enter", "Escape"]) {
    await waitBtn(page, "wait-h1-rq-1").click();
    await expect(page.getByRole("dialog", { name: "Hủy lệnh chờ" })).toBeVisible();
    expect(await question(page).locator('[data-slot="dialog-description"]').textContent()).toBe(`“Chờ ở máy build” trên build-01.\n${DROP_LINE}`);
    await expect(question(page).getByRole("button")).toHaveText(["Không", "Hủy lệnh chờ"]);
    if (close === "Không") await answer(page, "Không").click();
    else await page.keyboard.press(close);
    await expect(question(page), close).toHaveCount(0);
  }
  expect(await since(page, from, /^(host_place_cancel|task_cancel)$/)).toEqual([]);

  // with the keyboard: reached, pressed, confirmed
  await waitBtn(page, "wait-h1-rq-1").focus();
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(answer(page, "Hủy lệnh chờ")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "wait-h1-rq-1")).toHaveCount(0);
  expect((await since(page, from, /^(host_place_cancel|task_cancel)$/)).map((c) => [c.cmd, c.args])).toEqual([
    ["host_place_cancel", { hostId: "h1", id: "rq-1" }],
  ]);
  // the same id on this machine is another request
  await expect(row(page, "wait-local-rq-1")).toBeVisible();
});

test("AC151: the button of a wait is off until its cancel has answered", async ({ page }) => {
  await start(page, queued());
  await expect(waitBtn(page, "wait-local-rq-1")).toBeEnabled();
  await freeze(page);
  await setFake(page, { hostFault: { local: { host_place_cancel: { delayMs: 3_000 } } } } as unknown as Fake);
  const from = await mark(page);
  await waitBtn(page, "wait-local-rq-1").click();
  await answer(page, "Hủy lệnh chờ").click();
  await expect(waitBtn(page, "wait-local-rq-1")).toBeDisabled();
  await page.clock.runFor(3_500);
  await expect(row(page, "wait-local-rq-1")).toHaveCount(0);
  expect(await since(page, from, "host_place_cancel")).toHaveLength(1);
});

test("AC152: a wait that is over says so, another refusal shows the host's words, and a host that is gone gets nothing", async ({ page }) => {
  await start(page, queued());
  await expect(waitBtn(page, "wait-local-rq-1")).toBeVisible();
  const yes = async (id: string) => {
    await waitBtn(page, id).click();
    await answer(page, "Hủy lệnh chờ").click();
  };
  await setFake(page, { hostFault: { local: { host_place_cancel: { error: { code: "forbidden", message: "host không cho" } } } } } as unknown as Fake);
  await yes("wait-local-rq-1");
  await expect(page.getByText("host không cho")).toBeVisible();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
  await setFake(page, {
    hostFault: { local: { host_place_cancel: { error: { code: "not_found", message: "không có lần chạy đang chờ này" } } } },
  } as unknown as Fake);
  await yes("wait-local-rq-1");
  await expect(page.getByText(GONE)).toBeVisible();

  // the question is open when the host goes
  await waitBtn(page, "wait-h1-rq-1").click();
  const from = await mark(page);
  await setFake(page, { hostFault: { local: { hosts_connected: { error: "không hỏi được" } } } } as unknown as Fake);
  await answer(page, "Hủy lệnh chờ").click();
  await expect(page.getByText(/build-01: chưa nối|không hỏi được/).first()).toBeVisible();
  expect(await since(page, from, /^(host_place_cancel|host_connect)$/)).toEqual([]);
});

test("AC154: a dropped start is a row of Vừa xong marked Không chạy with the Task and the reason; one the owner cancelled is not", async ({ page }) => {
  await start(
    page,
    world({
      hostTasks: [task("tk-old", "Chờ quá lâu", { observed: "new" }), task("tk-mine", "Tôi đã hủy", { observed: "new" })],
      places: {
        local: places({
          removed: [
            { request: "rq-2", task: "tk-mine", askedAt: ago(60), removedAt: ago(1), reason: "cancelled" },
            { request: "rq-1", task: "tk-old", askedAt: ago(60), removedAt: ago(2), reason: "old" },
          ],
        }),
      },
    }),
  );
  const dropped = row(page, "removed-local-rq-1");
  await expect(section(page, "done").getByTestId("home-row-removed-local-rq-1")).toBeVisible();
  await expect(dropped).toContainText("Không chạy");
  await expect(dropped).toContainText("Chờ quá lâu");
  await expect(dropped).toContainText("Đã chờ quá 24 giờ");
  await expect(row(page, "removed-local-rq-2")).toHaveCount(0);
});

test("AC157: a host without the limit adds no row and no error, and is asked for the list no more while Home is shown", async ({ page }) => {
  await boot(page, world({ hostTasks: [live("tk-run", "Đang chạy đó")] }));
  const from = await mark(page);
  await openHome(page);
  await expect(row(page, "task-local-tk-run")).toBeVisible();
  await page.clock.runFor(35_000);
  expect(await listReads(page, from, "local")).toBeLessThanOrEqual(1);
  await expect(home(page)).not.toContainText("chỗ chạy");
  await expect(home(page)).not.toContainText("đọc thiếu");
  await expect(home(page).getByRole("alert")).toHaveCount(0);
});

test("AC158: a list read that fails keeps the rows read before and says so, and a host that is not connected is not read", async ({ page }) => {
  await start(page, queued());
  await expect(row(page, "wait-local-rq-1")).toBeVisible();
  await setFake(page, { hostFault: { local: { host_place_list: { error: { code: "internal", message: "database is locked" } } } } } as unknown as Fake);
  await tick(page);
  await expect(home(page)).toContainText("Máy này: đọc thiếu lệnh chờ");
  await expect(home(page)).toContainText("database is locked");
  await expect(home(page)).not.toContainText("[object Object]");
  await expect(row(page, "wait-local-rq-1")).toBeVisible();

  // h1 is read while it is connected, so that none after it is gone says something
  expect(await listReads(page, 0, "h1")).toBeGreaterThan(0);
  await setFake(page, { hostConn: { h1: { state: "disconnected" } } } as unknown as Fake);
  await tick(page);
  await expect(hostLine(page, "h1")).toContainText("chưa nối");
  const from = await mark(page);
  await page.clock.runFor(35_000);
  expect(await listReads(page, from, "h1")).toBe(0);
  expect(await since(page, from, "host_connect")).toEqual([]);
});

test("AC159: Home reads each host's list at most once in 10 s, and not again while one is unanswered", async ({ page }) => {
  await boot(page, queued());
  await openHome(page);
  await expect(row(page, "wait-h1-rq-1")).toBeVisible();
  await freeze(page);
  const from = await mark(page);
  await page.clock.runFor(30_000);
  for (const host of ["local", "h1"]) expect(await listReads(page, from, host), host).toBeLessThanOrEqual(3);
  await setFake(page, { hostFault: { local: { host_place_list: { never: true } } } } as unknown as Fake);
  const stuck = await mark(page);
  await page.clock.runFor(60_000);
  expect(await listReads(page, stuck, "local")).toBeLessThanOrEqual(1);
});

test("AC161: in English the waiting row, its question and the dropped row are English", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(
    page,
    world({
      hostTasks: [task("tk-w", "Waits", { observed: "new" }), task("tk-d", "Dropped", { observed: "new" })],
      places: {
        local: places({
          waiting: [waitFor("tk-w", "rq-1")],
          removed: [{ request: "rq-0", task: "tk-d", askedAt: ago(60), removedAt: ago(2), reason: "fence" }],
        }),
      },
    }),
  );
  await page.getByRole("group", { name: "View" }).first().getByRole("button", { name: "Home", exact: true }).click();
  await expect(row(page, "wait-local-rq-1")).toContainText("Waiting for a place");
  await expect(row(page, "removed-local-rq-0")).toContainText("The host has no fence");
  await expect(home(page)).toContainText("2/2");
  await expect(home(page)).not.toContainText("chỗ chạy");
  await row(page, "wait-local-rq-1")
    .getByRole("button", { name: /^Cancel waiting start: / })
    .click();
  await expect(question(page)).toContainText("The waiting start is dropped. The task stays as it is.");
});
