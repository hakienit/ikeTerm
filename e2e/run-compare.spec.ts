import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

// V5-8 (IKE-494): two ended runs of one workflow side by side (docs/v5-run-canvas-spec.md, AC53 to AC57, section 15). The host's reads
// are mocked in the shapes of 14.2 and 15.1.

type Findings = { blocker: number; high: number; medium: number; low: number };
const findings = (blocker: number, high: number, medium: number, low: number): Findings => ({ blocker, high, medium, low });
const compared = (more: Record<string, unknown> = {}) => ({ changed: false, findings: findings(0, 1, 2, 0), withFindings: findings(2, 1, 0, 3), ...more });

const after = (from: string, seconds: number) => new Date(Date.parse(from) + seconds * 1000).toISOString();
const run = (id: string, ticket: string, createdAt: string, seconds: number, more: Record<string, unknown> = {}) => ({
  id,
  workflowId: "wf",
  name: "Ship it",
  taskId: `tk-${id}`,
  state: "done",
  ticket,
  createdAt,
  endedAt: after(createdAt, seconds),
  decidedBy: "desktop",
  settings: { runtime: "claude" },
  trace: {},
  stages: [{ id: "build", name: "Giai đoạn build", state: "succeeded", round: 0, manual: false, steps: [] }],
  ...more,
});
const HERE = run("wr-1", "DEMO-9", "2026-12-29T07:00:00Z", 1810, { trace: { branch: "demo/new", commit: "4b7e2c1" } });
const OTHER = run("wr-2", "DEMO-7", "2026-12-26T02:00:00Z", 2465, { state: "failed", trace: { branch: "demo/old", commit: "9a1d0f3" } });
const RUNNING = run("wr-3", "DEMO-RUN", "2026-12-30T01:00:00Z", 60, { state: "running", endedAt: undefined });

/** One lần chạy. `undefined` is a value the host does not know. */
const tried = (attempt: number, ms?: number, costUsd?: number, turns?: number, outcome = "succeeded") => ({
  execution: `ex-${attempt}`,
  round: 0,
  attempt,
  outcome,
  startedAt: "2026-12-26T02:00:00Z",
  ms,
  costUsd,
  turns,
});
const node = (name: string, kind: string, role: string | undefined, tries: ReturnType<typeof tried>[] = [], more: Record<string, unknown> = {}) => ({
  id: `build:${name}`,
  kind,
  stage: "build",
  role,
  state: "succeeded",
  attempts: tries.length,
  tries,
  ...more,
});
const ROLES = { ui: "Giao diện", api: "Máy chủ", qa: "Kiểm thử", rv1: "Rà soát A", rv2: "Rà soát B", doc: "Tài liệu", sec: "Bảo mật" };
const graph = (id: string, nodes: ReturnType<typeof node>[]) => ({
  run: id,
  roles: ROLES,
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })),
});
const gate = () => node(".gate", "approval", undefined, [], { label: "Duyệt bản dựng" });

const HERE_NODES = graph("wr-1", [
  node("ui", "agent", "ui", [tried(1, 100_000, 0.25, 6)]),
  node("api", "agent", "api", [tried(1, 96_000, 0.5, 12)]),
  node("qa", "agent", "qa", [tried(1, 30_000, 0.125, 3)]),
  node("review", "agent", "rv1", [tried(1, 20_000, 0.25, 2)]),
  node("docs", "agent", "doc", [tried(1, 10_000, 0.125, 1)]),
  gate(),
]);
const OTHER_NODES = graph("wr-2", [
  node("ui", "agent", "ui", [tried(1, 60_000, 0.25, 4, "failed"), tried(2, 30_000, 0.25, 2, "lost"), tried(3, 15_000, 0.5, 35)]),
  node("api", "agent", "api", [tried(1, 200_000, 0.75, 20)]),
  node("old", "agent", "sec", [tried(1, 5000, 0.25, 1)]),
  node("qa", "agent", "qa", [], { state: "skipped" }),
  node("review", "agent", "rv2", [tried(1, 20_000, 0.25, 2)]),
  gate(),
]);

const RUNS = { wfRuns: [HERE, OTHER, RUNNING], wfNodes: { "wr-1": HERE_NODES, "wr-2": OTHER_NODES } };
/** What the mock answers `host_wfrun_compare` from, by the run asked `with`: the one place that names it. */
const answers = (by: Record<string, unknown>) => ({ wfCompare: by });

async function openRun(page: Page, fake: Record<string, unknown> = {}, id = "wr-1") {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [], ...RUNS, ...answers({ "wr-2": compared() }), ...fake } as unknown as Fake);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId(`run-${id}`).click();
  return view;
}

const button = (view: Locator) => view.getByRole("button", { name: "So sánh với…" });
const box = (view: Locator) => view.getByRole("combobox", { name: /So sánh với/ });
/** The tickets the choice offers. */
async function offered(page: Page, view: Locator) {
  const select = box(view);
  const native = (await select.evaluate((e) => e.tagName)) === "SELECT";
  if (!native) await select.click();
  const texts = await (native ? select.locator("option") : page.getByRole("option")).allTextContents();
  if (!native) await page.keyboard.press("Escape");
  return texts.flatMap((t) => t.match(/DEMO-\w+/g) ?? []).sort();
}
async function choose(page: Page, view: Locator, ticket: string) {
  const select = box(view);
  if ((await select.evaluate((e) => e.tagName)) === "SELECT") {
    await select.selectOption((await select.locator("option", { hasText: ticket }).getAttribute("value"))!);
  } else {
    await select.click();
    await page.getByRole("option", { name: new RegExp(ticket) }).click();
  }
}
async function compare(page: Page, fake: Record<string, unknown> = {}) {
  const view = await openRun(page, fake);
  await button(view).click();
  await choose(page, view, "DEMO-7");
  const table = view.getByRole("table");
  await expect(table).toBeVisible();
  return { view, table };
}

/** The row whose header starts with `name`: nth(0) of its cells is this run, nth(1) the other. */
const row = (table: Locator, name: string | RegExp) =>
  table.getByRole("row").filter({ has: table.page().getByRole("rowheader", { name: typeof name === "string" ? new RegExp(`^${name}`) : name }) });
const cell = (table: Locator, name: string | RegExp, side: 0 | 1) => row(table, name).getByRole("cell").nth(side);
const severity = (word: string) => new RegExp(`^Lỗi.*${word}`, "i");

test("AC53: the owner picks a run and sees every node of both side by side", async ({ page }) => {
  const { table } = await compare(page);
  await expect(table.getByRole("columnheader").nth(1)).toContainText("Lần chạy này");

  const here = cell(table, "Giao diện", 0);
  for (const said of ["Xong", /Số lần\s*1/, "1 phút 40 giây", "$0.25", /Lượt\s*6/]) await expect(here).toContainText(said);

  // three attempts: the time, the cost and the turns are those of all of them, and the lost one is named
  const other = cell(table, "Giao diện", 1);
  for (const said of [/Số lần\s*3/, /mất liên lạc/i, "1 phút 45 giây", "$1.00", /Lượt\s*41/]) await expect(other).toContainText(said);
  await expect(other).not.toContainText(/Thời gian\s*15 giây/);
  await expect(other).not.toContainText("ít nhất");

  await expect(cell(table, "Kiểm thử", 1)).toContainText("Đã bỏ qua");
  // a node with no lần chạy has a dash, not a zero
  const waited = cell(table, "Duyệt bản dựng", 0);
  await expect(waited).toContainText("—");
  await expect(waited).not.toContainText(/\$0|0 giây/);
});

test("AC53: the runs are compared by end state, time, cost, findings by severity, branch and commit", async ({ page }) => {
  const { table } = await compare(page);
  const both = async (name: string | RegExp, here: string | RegExp, other: string | RegExp) => {
    await expect(cell(table, name, 0)).toContainText(here);
    await expect(cell(table, name, 1)).toContainText(other);
  };
  await both("Kết thúc", "Xong", "Hỏng");
  await both("Thời gian", "30 phút 10 giây", "41 phút 5 giây");
  // the sum of the nodes of each
  await both("Chi phí", "$1.25", "$2.25");
  await both("Nhánh", "demo/new", "demo/old");
  await both("Commit", "4b7e2c1", "9a1d0f3");
  await both(severity("blocker"), "0", "2");
  await both(severity("high"), "1", "1");
  await both(severity("medium"), "2", "0");
  await both(severity("low"), "0", "3");
  // the run's time holds the waits for the owner, and a step's is that of all its attempts: the page says both
  await expect(row(table, "Thời gian").getByRole("rowheader")).toContainText(/chờ/i);
  await expect(table).toContainText(/mọi lần|tất cả các lần/);
});

test("AC53: Khác marks end state, a step's state, attempts and findings, and nothing else", async ({ page }) => {
  const { table } = await compare(page);
  for (const name of ["Kết thúc", severity("blocker"), severity("medium"), severity("low")]) {
    await expect(row(table, name), String(name)).toContainText("Khác nhau");
  }
  // a step's row says what differs
  for (const name of ["Giao diện", "Kiểm thử"]) await expect(row(table, name), name).toContainText("Khác:");
  // other time, cost, turns, branch and commit; a severity with the same count; a node that is the same
  for (const name of ["Máy chủ", "Thời gian", "Chi phí", "Nhánh", "Commit", severity("high"), "Duyệt bản dựng"]) {
    await expect(row(table, name), String(name)).toBeVisible();
    await expect(row(table, name), String(name)).not.toContainText("Khác");
  }
});

test("AC54: a step only one run has says so, another Role under the same id stays one row, and the order is that of the run", async ({ page }) => {
  const { table } = await compare(page);
  await expect(cell(table, "Tài liệu", 0)).toContainText("Chỉ có ở lần chạy này");
  await expect(cell(table, "Tài liệu", 1)).toHaveText(/Không có bước này/);
  await expect(cell(table, "Bảo mật", 0)).toHaveText(/Không có bước này/);
  await expect(cell(table, "Bảo mật", 1)).toContainText("Chỉ có ở lần chạy này");
  await expect(table.getByText("Chỉ có ở lần chạy này")).toHaveCount(2);

  const review = table.getByRole("row").filter({ hasText: "Rà soát" });
  await expect(review).toHaveCount(1);
  await expect(review.getByRole("cell").nth(0)).toContainText("Rà soát A");
  await expect(review.getByRole("cell").nth(1)).toContainText("Rà soát B");

  const names = await table.getByRole("rowheader").allTextContents();
  const at = ["Giao diện", "Máy chủ", "Bảo mật", "Kiểm thử", "Rà soát", "Tài liệu", "Duyệt bản dựng"].map((name) => names.findIndex((n) => n.startsWith(name)));
  expect(at, names.join(" | ")).toEqual([...at].sort((a, b) => a - b));
  expect(at).not.toContain(-1);
});

test("AC54: the page says that the workflow was changed between the two runs, and only then", async ({ page }) => {
  const { view, table } = await compare(page);
  await expect(cell(table, severity("blocker"), 1)).toContainText("2");
  await expect(view.getByText("Quy trình đã sửa giữa hai lần chạy")).toHaveCount(0);

  await view.getByRole("button", { name: "Đóng so sánh" }).click();
  await expect(view.getByRole("table")).toHaveCount(0);
  await setFake(page, answers({ "wr-2": compared({ changed: true }) }) as unknown as Fake);
  await button(view).click();
  await choose(page, view, "DEMO-7");
  await expect(view.getByText("Quy trình đã sửa giữa hai lần chạy")).toBeVisible();
});

test("AC55: from the button to the table only reads are sent, and no text of a node", async ({ page }) => {
  const secret = { state: "ok", input: { text: "TEXT-OF-A-NODE" }, output: { text: "TEXT-OF-A-NODE" } };
  const view = await openRun(page, { wfTexts: { "wr-1": { "build:ui": secret }, "wr-2": { "build:ui": secret } } });
  await expect(button(view)).toBeVisible();
  const all = () => page.evaluate(() => (window as any).__fake.calls as { cmd: string; args: any }[]);
  const before = await all();
  await button(view).click();
  await choose(page, view, "DEMO-7");
  await expect(cell(view.getByRole("table"), severity("blocker"), 1)).toContainText("2");

  const sent = (await all()).slice(before.length);
  const of = (cmd: string) => sent.filter((c) => c.cmd === cmd).map((c) => c.args);
  expect(of("wfrun_list")).toEqual([{ workflow: "wf", limit: 200 }]);
  expect(of("wfrun_get")).toEqual([{ id: "wr-2" }]);
  expect(
    of("host_wfrun_nodes")
      .map((a) => a.id)
      .sort(),
  ).toEqual(["wr-1", "wr-2"]);
  expect(of("host_wfrun_compare")).toEqual([{ id: "wr-1", with: "wr-2" }]);
  // the rest is what the page asks without the button: its polls, seen before it
  const reads = new Set([...before.map((c) => c.cmd), "wfrun_list", "wfrun_get", "host_wfrun_nodes", "host_wfrun_compare"]);
  expect(sent.map((c) => c.cmd).filter((cmd) => !reads.has(cmd))).toEqual([]);
  for (const cmd of ["host_wfrun_node_text", "events_page", "wfrun_start", "wfrun_cancel", "wfrun_resume", "wfrun_stage_done", "wfrun_delete", "gate_decide"]) {
    expect(
      (await all()).filter((c) => c.cmd === cmd),
      cmd,
    ).toHaveLength(0);
  }
  await expect(view).not.toContainText("TEXT-OF-A-NODE");
});

test("AC55: Mở lần chạy này stands in the other run's column only, and goes to that run", async ({ page }) => {
  const { view, table } = await compare(page);
  const open = view.getByRole("button", { name: /Mở lần chạy này/ });
  await expect(open).toHaveCount(1);
  await expect(
    table
      .getByRole("columnheader")
      .nth(2)
      .getByRole("button", { name: /Mở lần chạy này/ }),
  ).toBeVisible();
  await open.click();
  await expect(view.getByRole("table")).toHaveCount(0);
  await expect(view).toContainText("demo/old");
  await expect(view).not.toContainText("demo/new");
});

test("AC56: the list holds the ended runs of the run's own host, and every read goes to that host", async ({ page }) => {
  // both hosts hold a run of the same id as the one shown
  const far = [run("wr-1", "DEMO-FARHERE", "2026-12-28T07:00:00Z", 100), run("wr-5", "DEMO-FAR", "2026-12-27T07:00:00Z", 100)];
  const view = await openRun(page, {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    remote: {
      h1: {
        workflows: [],
        gates: [],
        runs: [...far, run("wr-6", "DEMO-FARRUN", "2026-12-30T07:00:00Z", 1, { state: "running", endedAt: undefined })],
        nodes: { "wr-1": HERE_NODES, "wr-5": OTHER_NODES },
        compare: { "wr-5": compared({ findings: findings(7, 7, 7, 7) }) },
      },
    },
  });
  await button(view).click();
  expect(await offered(page, view)).toEqual(["DEMO-7"]);

  await view.getByTestId("run-h1/wr-1").click();
  const before = (await page.evaluate(() => (window as any).__fake.calls)).length;
  await button(view).click();
  expect(await offered(page, view)).toEqual(["DEMO-FAR"]);
  await choose(page, view, "DEMO-FAR");
  await expect(cell(view.getByRole("table"), severity("blocker"), 0)).toContainText("7");
  const sent: { cmd: string; args: any }[] = (await page.evaluate(() => (window as any).__fake.calls)).slice(before);
  for (const cmd of ["wfrun_list", "wfrun_get", "host_wfrun_nodes", "host_wfrun_compare"]) {
    const calls = sent.filter((c) => c.cmd === cmd && (cmd !== "wfrun_list" || c.args.workflow));
    expect(calls.length, cmd).toBeGreaterThan(0);
    expect(
      calls.map((c) => c.args.hostId),
      cmd,
    ).toEqual(calls.map(() => "h1"));
  }
});

test("AC57: what nobody knows reads Không rõ, never 0, and a total with a part missing says ít nhất", async ({ page }) => {
  const nodes = (id: string, list: ReturnType<typeof node>[]) => ({ [id]: graph(id, list) });
  const { table } = await compare(page, {
    wfRuns: [HERE, { ...OTHER, trace: {} }],
    wfNodes: {
      ...nodes("wr-1", [
        // a lost attempt with no cost and no time, then one that has both
        node("ui", "agent", "ui", [tried(1, undefined, undefined, undefined, "lost"), tried(2, 5000, 0.25, 2)]),
        // two older attempts did not fit the answer
        node("api", "agent", "api", [tried(3, 7000, 0.5, 3)], { attempts: 3 }),
      ]),
      ...nodes("wr-2", [node("ui", "agent", "ui", [tried(1, 5000)]), node("api", "agent", "api", [tried(1, 6000)])]),
    },
  });
  await expect(cell(table, "Giao diện", 0)).toContainText(/Chi phí\s*ít nhất \$0\.25/);
  // never the known part as if it were the whole
  await expect(cell(table, "Giao diện", 0)).toContainText(/Thời gian\s*(Không rõ|ít nhất 5 giây)/);
  await expect(cell(table, "Máy chủ", 0)).toContainText(/Thời gian\s*(Không rõ|ít nhất)/);
  await expect(cell(table, "Máy chủ", 0)).toContainText(/Chi phí\s*(Không rõ|ít nhất \$0\.50)/);
  await expect(cell(table, "Giao diện", 1)).toContainText(/Chi phí\s*Không rõ/);
  await expect(cell(table, "Giao diện", 1)).toContainText(/Lượt\s*Không rõ/);
  await expect(cell(table, "Giao diện", 1)).not.toContainText("$0");

  await expect(cell(table, "Chi phí", 0)).toContainText("ít nhất $");
  await expect(cell(table, "Chi phí", 1)).toContainText("Không rõ");
  await expect(cell(table, "Chi phí", 1)).not.toContainText("$0");
  await expect(cell(table, "Nhánh", 1)).toContainText("Không rõ");
  await expect(cell(table, "Commit", 1)).toContainText("Không rõ");
  // made from the runs and their nodes, not from the event log
  expect(await callsTo(page, "events_page")).toHaveLength(0);
});

test("15.3: a run that is running has no So sánh với", async ({ page }) => {
  const view = await openRun(page, {}, "wr-3");
  await expect(view.getByRole("group", { name: "Cách xem lần chạy" })).toBeVisible();
  await expect(button(view)).toHaveCount(0);
});

test("15.4: no other ended run, and a read under way", async ({ page }) => {
  const view = await openRun(page, { wfRuns: [HERE, RUNNING] });
  await setFake(page, { hostFault: { local: { wfrun_list: { delayMs: 1500 } } } });
  await button(view).click();
  await expect(view.getByText("Đang đọc…")).toBeVisible();
  await expect(view.getByText("Chưa có lần chạy nào khác của quy trình này đã kết thúc.")).toBeVisible();
  await expect(view.getByRole("table")).toHaveCount(0);
});

test("15.4: a list of 200 runs says that older ones are not in it, a shorter one does not", async ({ page }) => {
  const older = "Chỉ xét 200 lần chạy mới nhất của quy trình; lần cũ hơn không có trong danh sách.";
  const more = Array.from({ length: 198 }, (_, i) => run(`old-${i}`, `OLD-${i}`, "2026-11-01T00:00:00Z", 60));
  const view = await openRun(page, { wfRuns: [HERE, OTHER, ...more.slice(1)] });
  await button(view).click();
  await expect(box(view)).toBeVisible();
  await expect(view.getByText(older)).toHaveCount(0);
  await view.getByRole("button", { name: "Đóng so sánh" }).click();
  await setFake(page, { wfRuns: [HERE, OTHER, ...more] } as unknown as Fake);
  await button(view).click();
  await expect(view.getByText(older)).toBeVisible();
});

test("15.4: a host that cannot draw a run has no table", async ({ page }) => {
  const view = await openRun(page, { wfNodes: {} });
  await button(view).click();
  await choose(page, view, "DEMO-7");
  await expect(view.getByText("Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")).toBeVisible();
  await expect(view.getByRole("table")).toHaveCount(0);
});

test("15.4: a host with no compare keeps the table and its numbers, and says what it cannot count", async ({ page }) => {
  const { view, table } = await compare(page, answers({}));
  await expect(
    view.getByText("Host này chưa đếm được lỗi và chưa biết quy trình có bị sửa hay không. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới."),
  ).toBeVisible();
  await expect(cell(table, "Chi phí", 0)).toContainText("$1.25");
  await expect(row(table, severity("blocker"))).toHaveCount(0);
  await expect(view.getByText("Quy trình đã sửa giữa hai lần chạy")).toHaveCount(0);
});

test("15.4: a compare that fails leaves the table, with its error and Thử lại", async ({ page }) => {
  const { view, table } = await compare(page, {
    hostFault: { local: { host_wfrun_compare: { error: { code: "internal", message: "mất kết nối tới host" } } } },
  });
  await expect(view.getByText(/mất kết nối tới host/)).toBeVisible();
  await expect(cell(table, "Chi phí", 0)).toContainText("$1.25");
  await expect(row(table, severity("blocker"))).toHaveCount(0);
  await setFake(page, { hostFault: {} });
  await view.getByRole("button", { name: "Thử lại" }).click();
  await expect(cell(table, severity("blocker"), 1)).toContainText("2");
  await expect(view.getByText(/mất kết nối tới host/)).toHaveCount(0);
});

test("15.4: a run deleted meanwhile gives its error, and the choice opens again", async ({ page }) => {
  const view = await openRun(page);
  await button(view).click();
  expect(await offered(page, view)).toEqual(["DEMO-7"]);
  const gone = { code: "not_found", message: "không có lần chạy wr-2" };
  await setFake(page, {
    hostFault: { local: { wfrun_get: { error: gone }, host_wfrun_nodes: { error: gone }, host_wfrun_compare: { error: gone } } },
  } as unknown as Fake);
  await choose(page, view, "DEMO-7");
  await expect(view.getByText(/không có lần chạy wr-2|Không còn lần chạy/).first()).toBeVisible();
  await expect(box(view)).toBeVisible();
  await expect(view.getByRole("table")).toHaveCount(0);
});

test("15.4: a host that is not ready says so", async ({ page }) => {
  const view = await openRun(page);
  await setFake(page, { hostFault: { local: { wfrun_list: { error: { code: "no_host", message: "chưa nối" } } } } } as unknown as Fake);
  await button(view).click();
  await expect(view.getByText("Host chưa sẵn sàng.")).toBeVisible();
  await expect(view.getByRole("table")).toHaveCount(0);
});
