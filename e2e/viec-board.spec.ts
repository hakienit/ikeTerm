import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { callsTo, installTauri, setFake, setViec, type Call, type Fake } from "./mock";

// V1-4 / IKE-310: the Desktop board, list, backlog and detail page of a Việc (docs/v1-4-desktop-board-spec.md, section 5, 13.3 and 13.6).
// Written from the acceptance criteria and the contract before the UI exists, so every test here fails until it lands. Names and test ids relied on:
//   viec-view, viec-card (data-id), viec-newest, viec-need, viec-why-<reason>, viec-cost, viec-blocked, viec-not-ready, viec-error, viec-capped-<status>,
//   viec-detail, viec-run-cost-<id>, viec-cut-<list>, viec-audit-flag, viec-import; regions named by status word; the buttons "Thao tác của <key>",
//   "Việc mới…", "Tải lại bảng Việc", "Cần bạn · n", "Cột Chờ xếp", "Đã hủy", groups "Kiểu bảng Việc" and "Ticket hay Việc"; menu items "Chuyển sang <status>",
//   "Xong", "Hủy", "Mở lại", "Chặn…", "Bỏ chặn", "Sửa…", "Mở chi tiết"; detail buttons "Nối Lượt giao…", "Bỏ nối", "Xem thay đổi", "Dòng thời gian",
//   "Quyết định trước khi nối", "Thêm"; the import dialog's "Nối Lượt giao" and "Nhập". Everything else (the pickers of the link dialogs, the wording of
//   "so far" and "no cost", a card's no-repo label, the keys of iketerm.viecView) is not in the contract: tests that need it go through the UI or skip it.

const T0 = "2026-12-13T09:00:00Z";

const workItem = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  key: `VIEC-${id.slice(3).toUpperCase()}`,
  type: "task",
  parent: null,
  title: `Title ${id.slice(3)}`,
  description: "",
  criteria: "",
  status,
  rev: 1,
  priority: 0,
  labels: [],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: null,
  repoId: null,
  decidedBy: "desktop",
  deciderId: "d1",
  decidedAt: T0,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
/** An ItemCard; `over` changes the Việc, `extra` the rest of the card. */
const card = (id: string, status: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  item: workItem(id, status, over),
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
  ...extra,
});
const detailOf = (c: any, over: Record<string, unknown> = {}) => ({
  card: c,
  tasks: [],
  runs: [],
  plans: [],
  gates: [],
  wfruns: [],
  prs: [],
  diffTask: null,
  cut: [],
  ...over,
});
const chainTask = (id: string, title: string) => ({ id, title, desired: "active", state: "running", createdAt: T0, updatedAt: T0 });
const chainRun = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  task: "tk-1",
  attempt: 1,
  desired: "stopped",
  observed: "exited",
  outcome: "succeeded",
  runPhase: null,
  mode: "headless",
  runtime: "claude",
  startedAt: T0,
  endedAt: T0,
  exitCode: 0,
  costUsd: 1,
  turns: 3,
  failure: null,
  limitKind: null,
  limitResetsAt: null,
  ...over,
});
const auditRow = (num: number, over: Record<string, unknown> = {}) => ({
  num,
  id: `au-${num}`,
  at: T0,
  hostUid: "h1",
  kind: "item.moved",
  actor: "desktop:ana",
  deciderId: "d1",
  targetKind: "item",
  targetId: "wi-a",
  item: "wi-a",
  task: null,
  execution: null,
  from: "todo",
  to: "doing",
  revBefore: 1,
  revAfter: 2,
  outcome: null,
  keyed: true,
  cpFirst: null,
  cpLast: null,
  cpCount: null,
  ...over,
});
const flagOk = { tamperEvident: true, reasons: [], keyKind: "keychain" };
const task = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  prompt: "",
  cwd: "/r/app",
  repo: null,
  desired: "active",
  observed: "running",
  createdAt: T0,
  updatedAt: T0,
  legacy: null,
  ...over,
});
const gh = {
  "git remote get-url": "git@github.com:o/r.git",
  "issue list": [{ number: 12, title: "Crash khi tải file lớn", url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [{ name: "bug" }] }],
  "issue view 12": { number: 12, title: "Crash khi tải file lớn", url: "https://github.com/o/r/issues/12", body: "Steps: upload a 2 GB file." },
};
/** One Việc id per status: "wi-b", "wi-t", "wi-d", "wi-r", "wi-x", "wi-c" (their titles are "Title b" and so on). */
const ID: Record<string, string> = { backlog: "wi-b", todo: "wi-t", doing: "wi-d", review: "wi-r", done: "wi-x", cancelled: "wi-c" };
const WORD: Record<string, string> = { backlog: "Chờ xếp", todo: "Chưa giao", doing: "Đang làm", review: "Chờ duyệt", done: "Xong", cancelled: "Đã hủy" };

type Opts = { layout?: "board" | "list"; seen?: boolean; view?: string | null };

/** Starts the app on the Agents view, tab "Việc", the layout `board` (13.3 "QA's fixed path"). */
async function open(page: Page, fake: Fake & Record<string, unknown> = {}, opts: Opts = {}) {
  await installTauri(page, fake as Fake);
  await page.addInitScript(
    ([layout, seen, view]) => {
      localStorage.setItem("iketerm.agentsLayout", "tasks");
      localStorage.setItem("iketerm.tasksLayout", layout as string);
      if (seen) localStorage.setItem("iketerm.viecSeen", "1");
      if (view) localStorage.setItem("iketerm.viecView", view as string);
    },
    [opts.layout ?? "board", !!opts.seen, opts.view ?? null] as const,
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
}
/** `open`, then waits for the Việc screen. */
async function openViec(page: Page, fake: Fake & Record<string, unknown> = {}, opts: Opts = {}) {
  await open(page, fake, opts);
  await expect(view(page)).toBeVisible({ timeout: 15000 });
}

const view = (page: Page) => page.getByTestId("viec-view");
const col = (page: Page, status: string) => view(page).getByRole("region", { name: WORD[status], exact: true });
const cardEl = (page: Page, id: string) => view(page).locator(`[data-testid="viec-card"][data-id="${id}"]`);
const toggle = (scope: Page | Locator, name: string) =>
  scope
    .getByRole("switch", { name, exact: true })
    .or(scope.getByRole("button", { name, exact: true }))
    .first();
const seg = (page: Page, group: string, option: string) =>
  view(page).getByRole("group", { name: group }).getByRole("button", { name: option, exact: true }).click();
const trigger = (page: Page, key: string) => page.getByRole("button", { name: `Thao tác của ${key}`, exact: true });
/** The Radix-style select of the design system: its trigger is a combobox, its list opens in a popover. */
async function pick(trigger: Locator, option: string | RegExp) {
  await trigger.click();
  await trigger.page().getByRole("option", { name: option }).click();
}
async function menu(page: Page, key: string, item: string | RegExp) {
  await trigger(page, key).click();
  await page.getByRole("menuitem", { name: item }).click();
}
async function openDetail(page: Page, key: string) {
  await menu(page, key, "Mở chi tiết");
  const d = page.getByTestId("viec-detail");
  await expect(d).toBeVisible();
  return d;
}
/** The calls of the commands matching `re`, in order. */
async function calls(page: Page, re: RegExp): Promise<Call[]> {
  const all: Call[] = await page.evaluate(() => (window as any).__fake.calls);
  return all.filter((c) => re.test(c.cmd));
}
const WRITES = /^host_item_(create|edit|move|close|block|link|unlink)$/;
const boards = (page: Page) => callsTo(page, "host_item_board");
const argsOf = (c: Call) => c.args.args;
/** Waits until a cycle has ended: the board calls stop growing (a cycle holds at least four reads). */
async function settled(page: Page) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const n = (await boards(page)).length;
        const same = n === last && n >= 4;
        last = n;
        return same;
      },
      { intervals: [600], timeout: 20000 },
    )
    .toBe(true);
}
/** The card on the ticket board/list row `key`, picked for the import, and the import dialog opened. */
async function importDialog(page: Page, key = "#12") {
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  await page.getByRole("checkbox", { name: `Chọn ${key}` }).check({ timeout: 10000 });
  await page.getByRole("button", { name: /^Nhập thành Việc… \(1\)$/ }).click();
  const dialog = page.getByTestId("viec-import");
  await expect(dialog).toBeVisible();
  return dialog;
}
/** Picks one entry in a link dialog whose control (radio, option, button, or a select to open first) the contract does not name. */
async function choose(scope: Locator, name: string) {
  if (await scope.getByRole("combobox").count()) await scope.getByRole("combobox").first().click();
  const page = scope.page();
  await page.getByRole("radio", { name }).or(page.getByRole("option", { name })).or(scope.getByRole("button", { name })).first().click();
}
const openLink = (page: Page) => callsTo(page, "plugin:opener|open_url");

// ---------- Which host ----------

test("a host without the Việc caps keeps the old boards and shows no Việc screen", async ({ page }) => {
  // no `viec`: the board answers null and every other host_item_* fails with host_too_old
  await open(page, { exec: gh, background: [{ sessionId: "bg1", id: "75d84dc0", pid: null, cwd: "/r/app", name: "probe", status: "busy" }] } as any);
  await expect.poll(async () => (await boards(page)).length, { timeout: 15000 }).toBeGreaterThan(0);
  // the ticket board is as today, in its old words
  await expect(page.locator('[data-ticket="#12"]')).toBeVisible({ timeout: 10000 });
  await expect(page.locator("[data-column]").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Bảng việc" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Cách xem việc" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cần bạn · / })).toBeVisible();
  for (const id of ["viec-view", "viec-not-ready", "viec-error"]) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Việc mới…" })).toHaveCount(0);
  expect(await calls(page, WRITES)).toEqual([]);
  // the session board is as today too
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Board" }).click();
  await expect(page.locator("main").getByRole("region", { name: "Đang chạy", exact: true })).toContainText("probe", { timeout: 8000 });
  await expect(page.getByTestId("viec-view")).toHaveCount(0);
});

test("while the host is not ready the Việc board says so and sends no write", async ({ page }) => {
  test.setTimeout(60_000);
  await openViec(page, { viec: { cards: [card("wi-a", "todo"), card("wi-d", "doing")] } });
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await setViec(page, { down: "no_host" });
  await expect(page.getByTestId("viec-not-ready")).toBeVisible({ timeout: 20000 });
  // the cards stay, every write is off
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await expect(cardEl(page, "wi-d")).toBeVisible();
  await expect(page.getByRole("button", { name: "Việc mới…" })).toBeDisabled();
  const t = trigger(page, "VIEC-A");
  if (await t.isEnabled()) {
    await t.click();
    for (const item of await page.getByRole("menuitem").all()) {
      if ((await item.innerText()).trim() !== "Mở chi tiết") await expect(item).toBeDisabled();
    }
    await page.keyboard.press("Escape");
  }
  expect(await calls(page, WRITES)).toEqual([]);
  // the next page answered removes it
  await setViec(page, { down: undefined });
  await expect(page.getByTestId("viec-not-ready")).toHaveCount(0, { timeout: 20000 });
  // host_stopping says the same
  await setViec(page, { down: "host_stopping" });
  await expect(page.getByTestId("viec-not-ready")).toBeVisible({ timeout: 20000 });
  await expect(cardEl(page, "wi-a")).toBeVisible();
  expect(await calls(page, WRITES)).toEqual([]);
});

test("Việc calls name only this machine's host", async ({ page }) => {
  const a = card("wi-a", "doing", { repo: "/r/app" });
  await openViec(page, {
    viec: { cards: [a], details: { "wi-a": detailOf(a, { diffTask: "tk-1" }) }, audit: { "wi-a": { rows: [auditRow(1)], flag: flagOk } } },
    hostTasks: [task("tk-1", "Lượt giao một")],
    review: {
      cwd: "/r/app",
      branch: "main",
      base: "origin/main",
      bases: ["origin/main"],
      onBase: true,
      blocked: null,
      ahead: 0,
      files: [],
      forge: "github",
      stamp: "s1",
    },
    exec: gh,
  } as any);
  await expect(cardEl(page, "wi-a")).toBeVisible();
  // the detail (detail, audit), its link dialog (task_list), the review it opens (host_review_read)
  const detail = await openDetail(page, "VIEC-A");
  await expect.poll(async () => (await calls(page, /^host_audit_list$/)).length).toBeGreaterThan(0);
  await detail.getByRole("button", { name: "Nối Lượt giao…" }).click();
  await expect.poll(async () => (await callsTo(page, "task_list")).length).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await detail.getByRole("button", { name: "Xem thay đổi" }).click();
  await expect.poll(async () => (await callsTo(page, "host_review_read")).length).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // the import dialog reads the Lượt giao to link
  const before = (await callsTo(page, "task_list")).length;
  await importDialog(page);
  await expect.poll(async () => (await callsTo(page, "task_list")).length).toBeGreaterThan(before);
  for (const re of [/^host_item_/, /^host_audit_/, /^host_review_/, /^task_list$/]) {
    const set = await calls(page, re);
    expect(set.length, String(re)).toBeGreaterThan(0);
    for (const c of set) expect("hostId" in c.args, `${c.cmd} ${JSON.stringify(c.args)}`).toBe(false);
  }
});

// ---------- Board, list, backlog, card ----------

test("each Việc sits in the column of its status", async ({ page }) => {
  const statuses = ["backlog", "todo", "doing", "review", "done", "cancelled"];
  await openViec(page, { viec: { cards: statuses.map((s) => card(ID[s], s)) } });
  // default columns: Chưa giao, Đang làm, Chờ duyệt, Xong; Chờ xếp and Đã hủy are not on the board
  for (const s of ["todo", "doing", "review", "done"]) await expect(col(page, s).locator(`[data-testid="viec-card"][data-id="${ID[s]}"]`)).toHaveCount(1);
  await expect(col(page, "backlog")).toHaveCount(0);
  await expect(col(page, "cancelled")).toHaveCount(0);
  await expect(cardEl(page, "wi-b")).toHaveCount(0);
  await expect(cardEl(page, "wi-c")).toHaveCount(0);
  // turned on, they hold their own cards
  await toggle(view(page), "Cột Chờ xếp").click();
  await toggle(view(page), "Đã hủy").click();
  for (const s of statuses) {
    const column = col(page, s);
    await expect(column.locator('[data-testid="viec-card"]')).toHaveCount(1);
    await expect(column.locator(`[data-testid="viec-card"][data-id="${ID[s]}"]`)).toHaveCount(1);
  }
  await expect(view(page).locator('[data-testid="viec-card"]')).toHaveCount(6);
});

test("the list and the backlog show the Việc of their status", async ({ page }) => {
  const statuses = ["backlog", "todo", "doing", "review", "done", "cancelled"];
  await openViec(page, { viec: { cards: statuses.map((s) => card(ID[s], s)) } });
  const shown = (id: string) => view(page).getByText(`Title ${id}`, { exact: true });
  await seg(page, "Kiểu bảng Việc", "Danh sách");
  await pick(view(page).getByLabel("Trạng thái"), WORD.done);
  await expect(shown("x")).toBeVisible({ timeout: 15000 });
  for (const id of ["b", "t", "d", "r", "c"]) await expect(shown(id)).toHaveCount(0);
  await pick(view(page).getByLabel("Trạng thái"), WORD.doing);
  await expect(shown("d")).toBeVisible({ timeout: 15000 });
  for (const id of ["b", "t", "r", "x", "c"]) await expect(shown(id)).toHaveCount(0);
  // the backlog is exactly the Chờ xếp Việc
  await seg(page, "Kiểu bảng Việc", "Chờ xếp");
  await expect(shown("b")).toBeVisible({ timeout: 15000 });
  for (const id of ["t", "d", "r", "x", "c"]) await expect(shown(id)).toHaveCount(0);
});

test("the cần bạn mark is shown on the card and never moves it", async ({ page }) => {
  const a = card("wi-a", "doing", {}, { needsYou: true, why: ["gate_pending", "failed"] });
  await openViec(page, { viec: { cards: [a, card("wi-b", "todo")] } });
  const c = cardEl(page, "wi-a");
  await expect(c.getByTestId("viec-need")).toBeVisible();
  await expect(c.getByTestId("viec-why-gate_pending")).toBeVisible();
  await expect(c.getByTestId("viec-why-failed")).toBeVisible();
  await expect(c.getByTestId("viec-why-waiting")).toHaveCount(0);
  await expect(cardEl(page, "wi-b").getByTestId("viec-need")).toHaveCount(0);
  // it stays in its status column
  await expect(col(page, "doing").locator('[data-testid="viec-card"][data-id="wi-a"]')).toHaveCount(1);
  // the filter keeps only marked cards, and is a read: no write was sent
  const filter = view(page).getByRole("button", { name: /^Cần bạn · / });
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(cardEl(page, "wi-b")).toHaveCount(0);
  await expect(col(page, "doing").locator('[data-testid="viec-card"][data-id="wi-a"]')).toHaveCount(1);
  expect(await calls(page, WRITES)).toEqual([]);
});

test("a card shows its cost and its newest Lượt giao", async ({ page }) => {
  const newest = {
    task: "tk-1",
    state: "running",
    createdAt: T0,
    execution: { id: "ex-1", attempt: 2, observed: "running", outcome: null, runPhase: "running", failure: null, startedAt: T0, endedAt: null },
    run: null,
  };
  const a = card("wi-a", "doing", {}, { newest, linked: 1, cost: { usd: 1.2345, runs: 3, costed: 2, pruned: 7 } });
  const b = card("wi-b", "todo", {}, { cost: { usd: 0.5, runs: 3, costed: 3, pruned: 0 } });
  await openViec(page, { viec: { cards: [a, b, card("wi-c", "review")] } });
  const cost = cardEl(page, "wi-a").getByTestId("viec-cost");
  await expect(cost).toContainText("$1.23");
  await expect(cost).toContainText("ước tính");
  await expect(cost).toContainText(/\b3\b/);
  await expect(cost).toContainText(/\b7\b/);
  // pruned is shown only when above 0
  await expect(cardEl(page, "wi-b").getByTestId("viec-cost")).toContainText("$0.50");
  await expect(cardEl(page, "wi-b").getByTestId("viec-cost")).not.toContainText(/\b7\b/);
  // the newest Lượt giao, or none
  await expect(cardEl(page, "wi-a").getByTestId("viec-newest")).not.toContainText("Chưa có Lượt giao");
  await expect(cardEl(page, "wi-c").getByTestId("viec-newest")).toContainText("Chưa có Lượt giao");
});

test("IKE-476: a run that lost its sign-in says so in ikeTerm's words, any other failure as it came", async ({ page }) => {
  const newest = (failure: string) => ({
    task: "tk-1",
    state: "failed",
    createdAt: T0,
    execution: { id: "ex-1", attempt: 1, observed: "exited", outcome: "failed", runPhase: null, failure, startedAt: T0, endedAt: T0 },
    run: null,
  });
  const cards = [
    card("wi-a", "doing", {}, { newest: newest("claude: the sign-in has ended"), linked: 1 }),
    card("wi-b", "doing", {}, { newest: newest("exit 1 | tee"), linked: 1 }),
  ];
  await openViec(page, { viec: { cards } });
  await expect(cardEl(page, "wi-a")).toContainText("Claude đã hết phiên đăng nhập. Đăng nhập lại rồi chạy lại.");
  await expect(cardEl(page, "wi-a")).not.toContainText("the sign-in has ended");
  await expect(cardEl(page, "wi-b")).toContainText("exit 1 | tee");
});

test("a card shows a pull request link only when it has one", async ({ page }) => {
  await openViec(page, {
    viec: {
      cards: [
        card("wi-a", "doing"),
        card("wi-b", "doing", {}, { pr: "https://github.com/o/r/pull/7" }),
        card("wi-c", "doing", {}, { pr: "javascript:alert(1)" }),
      ],
    },
  });
  await expect(cardEl(page, "wi-b")).toBeVisible();
  const pr = (id: string) => cardEl(page, id).getByRole("button", { name: "Mở PR" });
  await expect(pr("wi-a")).toHaveCount(0);
  await expect(pr("wi-c")).toHaveCount(0);
  await expect(pr("wi-b")).toHaveCount(1);
  await pr("wi-b").click();
  await expect.poll(async () => (await openLink(page)).length).toBe(1);
  expect((await openLink(page))[0].args.url).toBe("https://github.com/o/r/pull/7");
});

// ---------- Detail ----------

test("IKE-492: a line of the Việc's timeline that names a Lượt giao by its id alone reads with its title", async ({ page }) => {
  const a = card("wi-a", "doing");
  await openViec(page, {
    viec: {
      cards: [a],
      details: { "wi-a": detailOf(a, { tasks: [chainTask("tk-1", "Lượt giao một")] }) },
      events: { "wi-a": [{ seq: 1, ts: T0, day: "2026-12-13", type: "task.created", data: { task: "tk-1", observed: "new" } }] },
    },
  });
  const detail = await openDetail(page, "VIEC-A");
  await detail.getByRole("button", { name: "Dòng thời gian" }).click();
  await expect(detail.getByRole("region", { name: "Dòng thời gian" })).toContainText("Lượt giao một · new");
});

test("the detail shows the chain of the Việc and names a cut list", async ({ page }) => {
  const a = card("wi-a", "doing", { description: "Make the login redirect work", criteria: "The redirect keeps the query" });
  await openViec(page, {
    viec: {
      cards: [a],
      details: {
        "wi-a": detailOf(a, {
          tasks: [chainTask("tk-1", "Lượt giao một")],
          runs: [chainRun("r1", { attempt: 4 })],
          prs: [{ task: null, url: "https://github.com/o/r/pull/9", at: null }],
          cut: ["runs"],
        }),
      },
    },
  });
  const detail = await openDetail(page, "VIEC-A");
  await expect(detail).toContainText("Make the login redirect work");
  await expect(detail).toContainText("The redirect keeps the query");
  await expect(detail.getByRole("region", { name: "Lượt giao" })).toContainText("Lượt giao một");
  await expect(detail.getByRole("region", { name: "Pull request" })).toContainText("https://github.com/o/r/pull/9");
  await expect(detail.getByTestId("viec-cut-runs")).toBeVisible();
  await expect(detail.getByTestId("viec-cut-plans")).toHaveCount(0);
  // opened once, with the id (StrictMode's second effect shares the read)
  await expect.poll(async () => (await calls(page, /^host_item_detail$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_detail$/))[0])).toEqual({ id: "wi-a" });
});

test("a run without a recorded cost shows no cost, not zero", async ({ page }) => {
  const a = card("wi-a", "doing");
  await openViec(page, {
    viec: {
      cards: [a],
      details: {
        "wi-a": detailOf(a, {
          runs: [
            chainRun("r1", { costUsd: null }),
            chainRun("r2", { costUsd: 0.42, endedAt: null, outcome: null, observed: "running", runPhase: "running" }),
            chainRun("r3", { costUsd: 1.5 }),
          ],
        }),
      },
    },
  });
  const detail = await openDetail(page, "VIEC-A");
  const text = async (id: string) => (await detail.getByTestId(`viec-run-cost-${id}`).innerText()).trim();
  await expect(detail.getByTestId("viec-run-cost-r1")).toBeVisible();
  // ended, no cost: a words-only cell, no amount at all
  const none = await text("r1");
  expect(none).not.toMatch(/\$/);
  expect(none.length).toBeGreaterThan(0);
  // going: the amount is marked as so far, so it differs from the same amount of an ended run beyond the figure
  expect(await text("r2")).toContain("$0.42");
  expect(await text("r3")).toContain("$1.50");
  const rest = async (id: string) => (await text(id)).replace(/\$[\d.]+/, "").trim();
  expect((await rest("r2")).length).toBeGreaterThan(0);
  expect(await rest("r2")).not.toBe(await rest("r3"));
});

test("the detail reads the audit trail by Việc and shows when it is not tamper-evident", async ({ page }) => {
  const a = card("wi-a", "doing", { description: "Still shown without the audit" });
  const rows = [
    auditRow(2, { kind: "item.moved", actor: "desktop:ana", from: "todo", to: "doing" }),
    auditRow(1, { kind: "item.created", actor: "desktop:ben", from: null, to: "todo" }),
  ];
  await openViec(page, {
    viec: { cards: [a], audit: { "wi-a": { rows, flag: { tamperEvident: false, reasons: ["no key store on this machine"], keyKind: "file" } } } },
  });
  let detail = await openDetail(page, "VIEC-A");
  await expect.poll(async () => (await calls(page, /^host_audit_list$/)).length).toBeGreaterThan(0);
  expect(argsOf((await calls(page, /^host_audit_list$/))[0])).toMatchObject({ item: "wi-a" });
  await expect(detail).toContainText("item.moved");
  await expect(detail).toContainText("desktop:ana");
  await expect(detail).toContainText("desktop:ben");
  await expect(detail.getByTestId("viec-audit-flag")).toContainText("no key store on this machine");
  // without the cap `audit` the rest of the detail still shows
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viec-detail")).toHaveCount(0);
  await setViec(page, { auditOff: true });
  detail = await openDetail(page, "VIEC-A");
  await expect(detail).toContainText("Host này chưa có bản ghi quyết định");
  await expect(detail).toContainText("Still shown without the audit");
  await expect(detail).not.toContainText("desktop:ana");
});

test("the detail opens the review of the Lượt giao it points to", async ({ page }) => {
  const a = card("wi-a", "doing");
  const b = card("wi-b", "doing");
  await openViec(page, {
    viec: { cards: [a, b], details: { "wi-a": detailOf(a, { tasks: [chainTask("tk-1", "Fix login")], diffTask: "tk-1" }), "wi-b": detailOf(b) } },
    hostTasks: [task("tk-1", "Fix login")],
    review: {
      cwd: "/r/app",
      branch: "main",
      base: "origin/main",
      bases: ["origin/main"],
      onBase: true,
      blocked: null,
      ahead: 0,
      files: [{ path: "src/login.ts", status: "M", added: 3, removed: 1, committed: false, uncommitted: true }],
      forge: "github",
      stamp: "s1",
    },
  } as any);
  let detail = await openDetail(page, "VIEC-A");
  await detail.getByRole("button", { name: "Xem thay đổi" }).click();
  await expect(page.getByTestId("task-review")).toBeVisible();
  await expect.poll(async () => (await callsTo(page, "host_review_read")).length).toBeGreaterThan(0);
  expect((await callsTo(page, "host_review_read"))[0].args).toMatchObject({ task: "tk-1" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viec-detail")).toHaveCount(0);
  // diffTask null: no such action
  detail = await openDetail(page, "VIEC-B");
  await expect(detail.getByRole("button", { name: "Nối Lượt giao…" })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Xem thay đổi" })).toHaveCount(0);
});

// ---------- Writes ----------

test("a move and a close send the status and revision the page showed", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo", { rev: 7 }), card("wi-d", "doing", { rev: 4 })] } });
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await menu(page, "VIEC-A", "Chuyển sang Đang làm");
  await expect.poll(async () => (await calls(page, /^host_item_move$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_move$/))[0])).toEqual({ id: "wi-a", to: "doing", shownStatus: "todo", shownRev: 7 });
  await menu(page, "VIEC-D", "Xong");
  await expect.poll(async () => (await calls(page, /^host_item_close$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_close$/))[0])).toEqual({ id: "wi-d", shownStatus: "doing", shownRev: 4 });
  // done is never a move target
  for (const c of await calls(page, /^host_item_move$/)) expect(argsOf(c).to).not.toBe("done");
  // the card moves only when a read answers
  await expect(col(page, "done").locator('[data-testid="viec-card"][data-id="wi-d"]')).toHaveCount(1, { timeout: 15000 });
});

test("a refused write shows the host's message and the card stays", async ({ page }) => {
  test.setTimeout(90_000);
  await openViec(page, { viec: { cards: [card("wi-a", "todo")] } });
  await expect(cardEl(page, "wi-a")).toBeVisible();
  const refusals = [
    { code: "exists", message: "Dừng Lượt giao trước khi chuyển Việc này." },
    { code: "invalid_args", message: "Không chuyển được từ Chưa giao sang đó." },
    { code: "forbidden", message: "Desktop này không được chuyển Việc." },
  ];
  for (const refusal of refusals) {
    // a cycle just ended, so the next regular one is about 5 s away: a cycle inside 3 s is the one the refusal asked for
    await settled(page);
    await setViec(page, { fail: { host_item_move: refusal } });
    const before = (await boards(page)).length;
    await menu(page, "VIEC-A", "Chuyển sang Đang làm");
    await expect(page.getByText(refusal.message).first()).toBeVisible();
    await expect.poll(async () => (await boards(page)).length, { timeout: 3000 }).toBeGreaterThanOrEqual(before + 4);
    // one after another, each with a status
    const asked = (await boards(page)).slice(before, before + 4).map((c) => argsOf(c).status);
    expect(asked.every((s: unknown) => typeof s === "string")).toBe(true);
    await expect(col(page, "todo").locator('[data-testid="viec-card"][data-id="wi-a"]')).toHaveCount(1);
  }
});

test("a new Việc is created with only what the owner filled", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo")] } });
  await view(page).getByRole("button", { name: "Việc mới…" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tiêu đề").fill("Làm trang đăng nhập");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_create$/)).length).toBe(1);
  const first = argsOf((await calls(page, /^host_item_create$/))[0]);
  // title and type, nothing the owner left empty; the status is Chờ xếp when sent at all; no repo is needed
  expect(
    Object.keys(first).every((k) => ["title", "type", "status"].includes(k)),
    JSON.stringify(first),
  ).toBe(true);
  expect(first.title).toBe("Làm trang đăng nhập");
  expect(["epic", "story", "task", "bug", "research"]).toContain(first.type);
  if ("status" in first) expect(first.status).toBe("backlog");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // the new Việc is in Chờ xếp
  await toggle(view(page), "Cột Chờ xếp").click();
  await expect(col(page, "backlog")).toContainText("Làm trang đăng nhập", { timeout: 15000 });
  // a field the owner fills is sent
  await view(page).getByRole("button", { name: "Việc mới…" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tiêu đề").fill("Có mô tả");
  await dialog.getByLabel("Mô tả").fill("Chi tiết một");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_create$/)).length).toBe(2);
  const second = argsOf((await calls(page, /^host_item_create$/))[1]);
  expect(Object.keys(second).sort()).toEqual(expect.arrayContaining(["description", "title", "type"]));
  expect(
    Object.keys(second).every((k) => ["title", "type", "status", "description"].includes(k)),
    JSON.stringify(second),
  ).toBe(true);
  expect(second.description).toBe("Chi tiết một");
});

test("an edit sends only what changed", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "doing", { assignee: "ana", description: "old", labels: ["x"] })] } });
  await menu(page, "VIEC-A", "Sửa…");
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Tiêu đề")).toHaveValue("Title a");
  await dialog.getByLabel("Tiêu đề").fill("Title a edited");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_edit$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_edit$/))[0])).toEqual({ id: "wi-a", title: "Title a edited" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // an emptied field goes in `clear`; the status is never sent
  await menu(page, "VIEC-A", "Sửa…");
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Người làm").fill("");
  await dialog.getByLabel("Mô tả").fill("new");
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_edit$/)).length).toBe(2);
  const second = argsOf((await calls(page, /^host_item_edit$/))[1]);
  expect(second).toEqual({ id: "wi-a", description: "new", clear: ["assignee"] });
  expect("status" in second).toBe(false);
});

test("a blocked Việc shows its reason and keeps its status", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "doing", { rev: 3 })] } });
  await menu(page, "VIEC-A", "Chặn…");
  const dialog = page.getByRole("dialog");
  // a reason of spaces only is refused before any call
  await dialog.getByLabel("Lý do chặn").fill("     ");
  const go = dialog.getByRole("button", { name: "Chặn", exact: true });
  if (await go.isEnabled()) await go.click();
  await page.waitForTimeout(400);
  expect(await calls(page, /^host_item_block$/)).toEqual([]);
  // trimmed, then sent
  await dialog.getByLabel("Lý do chặn").fill("  waiting on the API key  ");
  await dialog.getByRole("button", { name: "Chặn", exact: true }).click();
  await expect.poll(async () => (await calls(page, /^host_item_block$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_block$/))[0])).toEqual({ id: "wi-a", blocked: true, reason: "waiting on the API key" });
  await expect(cardEl(page, "wi-a").getByTestId("viec-blocked")).toContainText("waiting on the API key", { timeout: 15000 });
  await expect(col(page, "doing").locator('[data-testid="viec-card"][data-id="wi-a"]')).toHaveCount(1);
  // blocking moves nothing
  expect(await calls(page, /^host_item_(move|close)$/)).toEqual([]);
});

test("a Lượt giao is linked from both sides and unlinked from the detail", async ({ page }) => {
  test.setTimeout(90_000);
  await openViec(page, {
    viec: { cards: [card("wi-a", "doing", { repo: "/r/app" }), card("wi-b", "todo", { repo: "/r/app" })] },
    hostTasks: [task("tk-1", "Lượt giao một"), task("tk-2", "Lượt giao hai")],
  });
  // from the Việc: pick one of the root Lượt giao
  let detail = await openDetail(page, "VIEC-A");
  await detail.getByRole("button", { name: "Nối Lượt giao…" }).click();
  let dialog = page.getByRole("dialog").last();
  await choose(dialog, "Lượt giao một");
  await dialog
    .getByRole("button", { name: /^Nối( Lượt giao)?$/ })
    .last()
    .click();
  await expect.poll(async () => (await calls(page, /^host_item_link$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_link$/))[0])).toEqual({ item: "wi-a", task: "tk-1" });
  await expect(detail.getByRole("region", { name: "Lượt giao" })).toContainText("Lượt giao một", { timeout: 15000 });
  await page.keyboard.press("Escape");
  // from the Lượt giao's own view, a link the host refuses with `exists` shows the host's message
  await setViec(page, { fail: { host_item_link: { code: "exists", message: "Lượt giao này đã nối với một Việc khác." } } });
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-2").click();
  await page.getByRole("button", { name: "Nối vào Việc…" }).click();
  dialog = page.getByRole("dialog").last();
  await choose(dialog, "Title b");
  await dialog
    .getByRole("button", { name: /^Nối( vào Việc)?$/ })
    .last()
    .click();
  await expect.poll(async () => (await calls(page, /^host_item_link$/)).length).toBe(2);
  expect(argsOf((await calls(page, /^host_item_link$/))[1])).toEqual({ item: "wi-b", task: "tk-2" });
  await expect(page.getByText("Lượt giao này đã nối với một Việc khác.").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // unlink from the detail: the Lượt giao leaves on the next read
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Việc", exact: true }).click();
  await expect(view(page)).toBeVisible({ timeout: 15000 });
  detail = await openDetail(page, "VIEC-A");
  await expect(detail.getByRole("region", { name: "Lượt giao" })).toContainText("Lượt giao một");
  await detail.getByRole("button", { name: "Bỏ nối" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_unlink$/)).length).toBe(1);
  expect(argsOf((await calls(page, /^host_item_unlink$/))[0])).toEqual({ task: "tk-1" });
  await expect(detail.getByRole("region", { name: "Lượt giao" })).not.toContainText("Lượt giao một", { timeout: 15000 });
});

// ---------- IKE-385: a Lượt giao that waits for a place is not linked ----------

/** A Lượt giao that has not run: only such a one can wait (a running Task does not). */
const idle = (id: string, title: string, over: Record<string, unknown> = {}) => task(id, title, { observed: "new", ...over });
/** This machine's host with a limit of one run, full, and `id` waiting for the place. */
const waitingFor = (id: string) => ({
  local: { limit: 1, going: 1, waiting: [{ task: id, request: "rq-1", askedAt: "2026-12-13T10:00:00Z" }], removed: [] },
});
const links = async (page: Page) => (await calls(page, /^host_item_link$/)).map(argsOf);
const linkButton = (dialog: Locator) => dialog.getByRole("button", { name: "Nối", exact: true });
const twoRoots = [idle("tk-w", "Lượt giao đang chờ"), idle("tk-f", "Lượt giao rảnh")];

async function linkFromViec(page: Page) {
  const detail = await openDetail(page, "VIEC-A");
  await detail.getByRole("button", { name: "Nối Lượt giao…" }).click();
  return page.getByRole("dialog").last();
}
async function linkFromTask(page: Page, id: string) {
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByTestId("host-tasks").getByTestId(`task-${id}`).click();
  await page.getByRole("button", { name: "Nối vào Việc…" }).click();
  return page.getByRole("dialog").last();
}

test("IKE-385: the link dialog of a Việc lists a Lượt giao that waits, off, with Chờ chỗ chạy, and the others stay on", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "doing", { repo: "/r/app" })] }, hostTasks: twoRoots, places: waitingFor("tk-w") } as any);
  const dialog = await linkFromViec(page);
  await dialog.getByRole("combobox").click();
  const held = page.getByRole("option", { name: /Lượt giao đang chờ/ });
  await expect(held).toContainText("Chờ chỗ chạy");
  await expect(held).toBeDisabled();
  const free = page.getByRole("option", { name: /Lượt giao rảnh/ });
  await expect(free).toBeEnabled();
  await expect(free).not.toContainText("Chờ chỗ chạy");
});

for (const from of ["Việc", "Task"] as const)
  test(`IKE-385: from the ${from}, a wait made after the pick sends no host_item_link and turns Nối off`, async ({ page }) => {
    await openViec(page, { viec: { cards: [card("wi-a", "doing", { repo: "/r/app" })] }, hostTasks: twoRoots, places: waitingFor("tk-other") } as any);
    const dialog = from === "Việc" ? await linkFromViec(page) : await linkFromTask(page, "tk-w");
    await choose(dialog, from === "Việc" ? "Lượt giao đang chờ" : "Title a");
    await expect(linkButton(dialog)).toBeEnabled();
    await setFake(page, { places: waitingFor("tk-w") } as any);
    await linkButton(dialog).click();
    await expect(dialog.getByText("Chờ chỗ chạy")).toBeVisible();
    await expect(linkButton(dialog)).toBeDisabled();
    expect(await links(page)).toEqual([]);
  });

test("IKE-385: a list of waits that cannot be read shows the host's words in the link dialog, and linking still works", async ({ page }) => {
  await openViec(page, {
    viec: { cards: [card("wi-a", "doing", { repo: "/r/app" })] },
    hostTasks: twoRoots,
    places: { local: { error: { code: "internal", message: "database is locked" } } },
  } as any);
  const dialog = await linkFromViec(page);
  await expect(dialog.getByRole("alert")).toContainText("database is locked");
  await expect(dialog).not.toContainText("[object Object]");
  await choose(dialog, "Lượt giao rảnh");
  await linkButton(dialog).click();
  await expect.poll(() => links(page)).toEqual([{ item: "wi-a", task: "tk-f" }]);
});

/** Two given tickets, #12 and #13, each with its Lượt giao (tk-12, tk-13), in the import dialog. */
async function importTwo(page: Page, places: Record<string, unknown>) {
  const url = (n: number) => `https://github.com/o/r/issues/${n}`;
  const issue = (n: number) => ({ number: n, title: `Ticket ${n}`, url: url(n), state: "OPEN", labels: [] });
  const assignments = [12, 13].map((n) => ({
    key: `/r/app|#${n}`,
    repo: "/r/app",
    ticket: `#${n}`,
    at: Date.parse("2026-11-28T09:00:00Z"),
    how: "fill",
  }));
  await openViec(page, {
    viec: { cards: [] },
    exec: { ...gh, "issue list": [issue(12), issue(13)], "issue view 12": issue(12), "issue view 13": issue(13) },
    assign: JSON.stringify({ version: 1, assignments, lastWorkflow: {}, jiraRepo: {} }),
    hostTasks: [12, 13].map((n) => idle(`tk-${n}`, `#${n}`, { legacy: { kind: "card", id: `/r/app|#${n}` } })),
    places,
  } as any);
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  for (const n of [12, 13]) await page.getByRole("checkbox", { name: `Chọn #${n}` }).check({ timeout: 10000 });
  await page.getByRole("button", { name: /^Nhập thành Việc… \(2\)$/ }).click();
  const dialog = page.getByTestId("viec-import");
  const row = (n: number) => dialog.getByRole("listitem").filter({ hasText: `Ticket ${n}` });
  const box = (n: number) => row(n).getByRole("checkbox", { name: "Nối Lượt giao" });
  await expect(box(13)).toBeChecked({ timeout: 10000 });
  return { dialog, row, box };
}
/** Both Việc are made, and only the Lượt giao of #13 is linked. */
async function onlyTheOtherLinked(page: Page, row: (n: number) => Locator) {
  await expect(row(13)).toContainText("và nối Lượt giao.");
  await expect(row(12)).toContainText(/Đã nhập thành [^ ]+\./);
  await expect(row(12)).not.toContainText("và nối Lượt giao.");
  await expect(row(12)).toContainText("Chờ chỗ chạy");
  const made = (await calls(page, /^host_item_create$/)).map(argsOf);
  expect(made.map((a) => [a.status, a.repo])).toEqual([
    ["todo", "/r/app"],
    ["todo", "/r/app"],
  ]);
  expect((await links(page)).map((l) => l.task)).toEqual(["tk-13"]);
}

test("IKE-385: the import makes the Việc of a Lượt giao that waits, leaves it unlinked, and goes on with the rest", async ({ page }) => {
  const { dialog, row, box } = await importTwo(page, waitingFor("tk-12"));
  await expect(box(12)).toBeDisabled();
  await expect(box(12)).not.toBeChecked();
  await expect(row(12)).toContainText("Chờ chỗ chạy");
  await expect(row(13)).not.toContainText("Chờ chỗ chạy");
  await dialog.getByRole("button", { name: "Nhập", exact: true }).click();
  await onlyTheOtherLinked(page, row);
});

test("IKE-385: the import reads the list once more before the links, so a wait made after it opened is not linked", async ({ page }) => {
  const { dialog, row, box } = await importTwo(page, waitingFor("tk-other"));
  await expect(box(12)).toBeChecked();
  await setFake(page, { places: waitingFor("tk-12") } as any);
  await dialog.getByRole("button", { name: "Nhập", exact: true }).click();
  await onlyTheOtherLinked(page, row);
});

const HELD_UNLINK = "Lượt giao này đang chờ chỗ chạy. Muốn bỏ nối thì hủy lệnh chờ ở Trang chủ.";
const LIST_OR_UNLINK = /^(host_place_list|host_item_unlink)$/;
/** The detail of VIEC-A, open, with one linked Lượt giao "tk-w". */
async function linkedDetail(page: Page, places: Record<string, unknown>) {
  const a = card("wi-a", "doing", { repo: "/r/app" }, { linked: 1 });
  const details = { "wi-a": detailOf(a, { tasks: [chainTask("tk-w", "Lượt giao đang chờ")] }) };
  await openViec(page, { viec: { cards: [a], details }, hostTasks: [idle("tk-w", "Lượt giao đang chờ")], places } as any);
  const region = (await openDetail(page, "VIEC-A")).getByRole("region", { name: "Lượt giao" });
  await expect(region).toContainText("Lượt giao đang chờ");
  return region;
}

test("IKE-385: Bỏ nối of a Lượt giao that waits sends no unlink and says to cancel the wait on Trang chủ", async ({ page }) => {
  const region = await linkedDetail(page, waitingFor("tk-other"));
  // the wait starts after the detail was opened: the list is read at the click
  await setFake(page, { places: waitingFor("tk-w") } as any);
  await region.getByRole("button", { name: "Bỏ nối" }).click();
  await expect(page.getByText(HELD_UNLINK)).toBeVisible();
  expect(await calls(page, /^host_item_unlink$/)).toEqual([]);
  await expect(region).toContainText("Lượt giao đang chờ");
});

for (const [name, places] of [
  ["does not wait", waitingFor("tk-other")],
  ["is on a host whose list of waits cannot be read", { local: { error: { code: "internal", message: "database is locked" } } }],
] as const)
  test(`IKE-385: Bỏ nối of a Lượt giao that ${name} reads the list, then unlinks it once`, async ({ page }) => {
    const region = await linkedDetail(page, places);
    // a slow list: the second press of the double click comes while the first is out
    await setFake(page, { hostFault: { local: { host_place_list: { delayMs: 500 } } } } as any);
    const before = (await calls(page, LIST_OR_UNLINK)).length;
    await region.getByRole("button", { name: "Bỏ nối" }).dblclick();
    await expect(region).not.toContainText("Lượt giao đang chờ", { timeout: 15000 });
    const sent = (await calls(page, LIST_OR_UNLINK)).slice(before);
    expect(sent.map((c) => c.cmd)).toEqual(["host_place_list", "host_item_unlink"]);
    expect(argsOf(sent[1])).toEqual({ task: "tk-w" });
    await expect(page.getByText(HELD_UNLINK)).toHaveCount(0);
  });

// ---------- Import, old cards, old boards ----------

test("an imported ticket sends the host only its key, title and link", async ({ page }) => {
  const CAN = "CANARY";
  const url = `https://u:${CAN}@h.example/p?t=${CAN}#${CAN}`;
  await openViec(page, {
    viec: { cards: [] },
    exec: {
      "git remote get-url": "git@github.com:o/r.git",
      "issue list": [{ number: 12, title: "Crash khi tải file lớn", url, state: "OPEN", labels: [{ name: CAN }], assignees: [{ login: CAN }] }],
      "issue view 12": { number: 12, title: "Crash khi tải file lớn", url, body: `${CAN} body` },
    },
  });
  const dialog = await importDialog(page);
  await dialog.getByRole("button", { name: "Nhập", exact: true }).click();
  await expect.poll(async () => (await calls(page, /^host_item_create$/)).length).toBe(1);
  const args = argsOf((await calls(page, /^host_item_create$/))[0]);
  expect(Object.keys(args).sort()).toEqual(["source", "title", "type"]);
  expect(Object.keys(args.source).sort()).toEqual(["key", "tracker", "url"]);
  expect(args.source).toEqual({ tracker: "github", key: "#12", url: "https://h.example/p" });
  expect(args.title).toBe("Crash khi tải file lớn");
  // the canary is in no call of any command
  const all: Call[] = await page.evaluate(() => (window as any).__fake.calls);
  expect(JSON.stringify(all)).not.toContain(CAN);
});

test("the Việc board takes the ticket board's place and keeps the loose sessions", async ({ page }) => {
  await openViec(page, {
    viec: { cards: [card("wi-a", "doing", {}, { needsYou: true, why: ["failed"] }), card("wi-b", "todo")] },
    exec: gh,
    background: [{ sessionId: "bg9", id: "9a8b7c6d", pid: null, cwd: "/w/other", name: "loose one", status: "busy" }],
  } as any);
  await expect(cardEl(page, "wi-a")).toBeVisible();
  // the ticket board is gone
  await expect(page.locator("[data-column]")).toHaveCount(0);
  await expect(page.locator("article[data-ticket]")).toHaveCount(0);
  // the loose sessions and a "Cần bạn" filter are on the same screen
  await expect(view(page).getByRole("region", { name: /^Phiên chưa gắn/ })).toContainText("loose one");
  await expect(view(page).getByRole("button", { name: /^Cần bạn · / })).toBeVisible();
  // the ticket list still offers import and giving
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  await expect(page.locator('[data-ticket="#12"]').first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: "Giao cho agent…" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Nhập thành Việc…/ }).first()).toBeVisible();
});

// ---------- Text, links ----------

test("host text is shown as text, never as markup", async ({ page }) => {
  test.setTimeout(90_000);
  const EVIL = '<img src=x onerror="window.__x=1"><b>b</b>';
  const ev = (tag: string) => `${EVIL}${tag}`;
  const a = card(
    "wi-a",
    "doing",
    {
      title: ev("title"),
      description: ev("description"),
      criteria: ev("criteria"),
      labels: [ev("label")],
      assignee: ev("assignee"),
      blocked: true,
      blockedReason: ev("blocked"),
      source: { tracker: "github", key: ev("srckey"), url: ev("srcurl") },
    },
    { pr: null },
  );
  const b = card("wi-b", "todo", { title: "Plain" });
  const noMarkup = async () => {
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator("b").filter({ hasText: /^b$/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  };
  await openViec(page, {
    viec: {
      cards: [a, b],
      details: {
        "wi-a": detailOf(a, {
          tasks: [chainTask("tk-1", ev("task"))],
          runs: [chainRun("r1", { failure: ev("failure"), outcome: "failed" })],
          plans: [
            {
              id: "pl-1",
              task: "tk-1",
              state: "proposed",
              createdAt: T0,
              steps: [{ key: "s1", title: ev("step"), state: "pending", gate: false, task: null }],
              stepsCut: false,
            },
          ],
          gates: [
            {
              id: "gt-1",
              task: "tk-1",
              kind: "stage",
              state: "approved",
              execution: null,
              createdAt: T0,
              decidedAt: T0,
              decidedBy: "desktop",
              run: "wr-1",
              stage: "ship",
              label: ev("gate"),
              push: { branch: ev("branch"), url: null, pushing: false, blocked: null, error: ev("pusherr") },
            },
          ],
          wfruns: [
            { id: "wr-1", name: ev("wfrun"), state: "running", task: "tk-1", startedAt: T0, endedAt: null, stages: [{ id: ev("stage"), state: "running" }] },
          ],
        }),
      },
      events: { "wi-a": [{ seq: 1, ts: T0, day: "2026-12-13", type: "item.created", data: { title: ev("event") } }] },
      audit: {
        "wi-a": {
          rows: [auditRow(1, { actor: ev("actor"), kind: ev("auditkind") })],
          flag: { tamperEvident: false, reasons: [ev("reason")], keyKind: "file" },
        },
      },
    },
    exec: { ...gh, "issue list": [{ number: 12, title: ev("ticket"), url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [] }] },
  } as any);
  // the board: title and reason, and the host's refusal text
  await expect(cardEl(page, "wi-a")).toContainText(ev("title"));
  await expect(cardEl(page, "wi-a").getByTestId("viec-blocked")).toContainText(ev("blocked"));
  await setViec(page, { fail: { host_item_move: { code: "invalid_args", message: ev("err") } } });
  await menu(page, "VIEC-B", "Chuyển sang Đang làm");
  await expect(page.getByText(ev("err"), { exact: false }).first()).toBeVisible();
  await noMarkup();
  // the detail
  const detail = await openDetail(page, "VIEC-A");
  for (const tag of [
    "description",
    "criteria",
    "label",
    "assignee",
    "srckey",
    "srcurl",
    "task",
    "failure",
    "step",
    "gate",
    "branch",
    "pusherr",
    "wfrun",
    "stage",
    "actor",
    "auditkind",
    "reason",
  ]) {
    await expect(detail, tag).toContainText(ev(tag));
  }
  await detail.getByRole("button", { name: "Dòng thời gian" }).click();
  await expect(detail, "event").toContainText(ev("event"), { timeout: 15000 });
  await noMarkup();
  await page.keyboard.press("Escape");
  // the tracker title in the import dialog
  const dialog = await importDialog(page);
  await expect(dialog).toContainText(ev("ticket"));
  await noMarkup();
});

test("an empty pull request address shows no link", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, {
    hostTasks: [task("tk-1", "Fix login", { prompt: "Fix the login form", cwd: "/w/app", observed: "succeeded" })],
    review: {
      cwd: "/w/app",
      branch: "main",
      base: "origin/main",
      bases: ["origin/main"],
      onBase: true,
      blocked: null,
      ahead: 0,
      files: [{ path: "src/login.ts", status: "M", added: 3, removed: 1, committed: false, uncommitted: true }],
      forge: "github",
      stamp: "s1",
    },
    reviewMade: { url: "", branch: "ikt/fix-login" },
  } as any);
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-1").click();
  const makePr = async (made: { url: string; branch: string }) => {
    await setFake(page, { reviewMade: made });
    await page.getByTestId("host-tasks").getByRole("button", { name: "Xem thay đổi" }).click();
    const dlg = page.getByTestId("task-review");
    await dlg.getByRole("button", { name: "Tạo PR…" }).click();
    await dlg.getByRole("button", { name: "Tạo PR", exact: true }).click();
    await expect(dlg).toContainText(`Đã tạo PR từ nhánh ${made.branch}.`);
    return dlg;
  };
  const link = (dlg: Locator) => dlg.getByRole("alert").filter({ hasText: "Đã tạo PR" }).getByRole("button");
  // an empty address and a javascript: one: the message, no button
  let dlg = await makePr({ url: "", branch: "ikt/a" });
  await expect(link(dlg)).toHaveCount(0);
  await page.keyboard.press("Escape");
  dlg = await makePr({ url: "javascript:alert(1)", branch: "ikt/b" });
  await expect(link(dlg)).toHaveCount(0);
  expect(await openLink(page)).toEqual([]);
  await page.keyboard.press("Escape");
  // an https address: the button opens exactly that address
  dlg = await makePr({ url: "https://github.com/o/r/pull/7", branch: "ikt/c" });
  await dlg.getByRole("button", { name: "https://github.com/o/r/pull/7" }).click();
  await expect.poll(async () => (await openLink(page)).length).toBe(1);
  expect((await openLink(page))[0].args.url).toBe("https://github.com/o/r/pull/7");
});

test("only a host work item is called Việc", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo")] }, exec: gh });
  const layout = page.getByRole("group", { name: "Ticket hay Việc" });
  await expect(layout.getByRole("button", { name: "Ticket", exact: true })).toBeVisible();
  await expect(layout.getByRole("button", { name: "Việc", exact: true })).toBeVisible();
  await layout.getByRole("button", { name: "Ticket", exact: true }).click();
  const aside = page.getByRole("complementary", { name: "Bộ lọc ticket" });
  await expect(aside).toBeVisible();
  await expect(page.getByRole("region", { name: "Danh sách ticket" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Chi tiết ticket" })).toBeVisible();
  // the filter column is titled "Ticket" (its title and the layout option)
  expect(await aside.getByText("Ticket", { exact: true }).count()).toBeGreaterThanOrEqual(2);
  await expect(page.locator('[data-ticket="#12"]').first()).toBeVisible({ timeout: 10000 });
  // apart from the layout control, no element of the list, the filter column or the detail has a name holding "việc"; the import buttons are the one exception the
  // spec's own 13.3 makes ("Nhập thành Việc…"), reported as a contract gap
  const offenders = await page.evaluate(() => {
    const out: string[] = [];
    const scopes = ['[aria-label="Bộ lọc ticket"]', '[aria-label="Danh sách ticket"]', '[aria-label="Chi tiết ticket"]'];
    for (const sel of scopes) {
      for (const root of Array.from(document.querySelectorAll(sel))) {
        for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
          if (el.closest('[aria-label="Ticket hay Việc"]')) continue;
          const names = [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder")];
          if (el.children.length === 0) names.push(el.textContent);
          for (const n of names) if (n && /việc/i.test(n) && !/^\s*Nhập thành Việc/.test(n)) out.push(`${sel}: ${n.trim()}`);
        }
      }
    }
    return out;
  });
  expect(offenders).toEqual([]);
});

// ---------- Appended 2026-12-13 ----------

test("the detail reads the decisions made before a link by the id of the gate, Plan or run decided", async ({ page }) => {
  const a = card("wi-a", "doing");
  const gate = {
    id: "gt-1",
    task: "tk-1",
    kind: "stage",
    state: "approved",
    execution: null,
    createdAt: T0,
    decidedAt: T0,
    decidedBy: "desktop",
    run: "wr-1",
    stage: "ship",
    label: "Push",
    push: { branch: "ikt/x", url: null, pushing: false, blocked: null, error: null },
  };
  const plan = {
    id: "pl-1",
    task: "tk-1",
    state: "approved",
    createdAt: T0,
    steps: [{ key: "s1", title: "Step one", state: "pending", gate: false, task: null }],
    stepsCut: false,
  };
  const wfrun = { id: "wr-1", name: "Ship it", state: "running", task: "tk-1", startedAt: T0, endedAt: null, stages: [{ id: "ship", state: "running" }] };
  // 260 rows with no Việc beat any page size the page may ask for, so "Thêm" has a next page
  const many = Array.from({ length: 260 }, (_, i) =>
    auditRow(i + 1, { kind: "gate.decided", actor: `before-${i + 1}`, targetKind: "gate", targetId: "gt-1", item: null }),
  );
  await openViec(page, {
    viec: {
      cards: [a],
      details: { "wi-a": detailOf(a, { gates: [gate], plans: [plan], wfruns: [wfrun] }) },
      audit: {
        "wi-a": { rows: [auditRow(500)], flag: flagOk },
        "target:gt-1": {
          rows: [...many, auditRow(300, { kind: "gate.decided", actor: "after-link", targetKind: "gate", targetId: "gt-1", item: "wi-a" })],
          flag: flagOk,
        },
        "target:pl-1": { rows: [auditRow(5, { kind: "plan.approved", actor: "plan-actor", targetKind: "plan", targetId: "pl-1", item: null })], flag: flagOk },
        "target:wr-1": { rows: [auditRow(6, { kind: "wfrun.started", actor: "run-actor", targetKind: "wfrun", targetId: "wr-1", item: null })], flag: flagOk },
      },
    },
  });
  const detail = await openDetail(page, "VIEC-A");
  await expect.poll(async () => (await calls(page, /^host_audit_list$/)).length).toBeGreaterThan(0);
  // nothing by target until the button is pressed
  expect((await calls(page, /^host_audit_list$/)).filter((c) => "target" in argsOf(c))).toEqual([]);
  const before = async (name: string) => detail.getByRole("region", { name, exact: true }).getByRole("button", { name: "Quyết định trước khi nối" });
  await (await before("Gate")).click();
  await expect.poll(async () => (await calls(page, /^host_audit_list$/)).filter((c) => argsOf(c).target === "gt-1").length).toBe(1);
  const g1 = (await calls(page, /^host_audit_list$/)).filter((c) => argsOf(c).target === "gt-1")[0];
  expect("item" in argsOf(g1)).toBe(false);
  const gate_ = detail.getByRole("region", { name: "Gate", exact: true });
  await expect(gate_).toContainText("before-260");
  // the row of the same target that has a Việc is not shown here
  await expect(gate_).not.toContainText("after-link");
  // "Thêm" asks before = the answer's next (the last num of the page)
  await gate_.getByRole("button", { name: "Thêm" }).click();
  await expect.poll(async () => (await calls(page, /^host_audit_list$/)).filter((c) => argsOf(c).target === "gt-1").length).toBe(2);
  const g2 = (await calls(page, /^host_audit_list$/)).filter((c) => argsOf(c).target === "gt-1")[1];
  expect(argsOf(g2).before).toBe(262 - (argsOf(g1).limit ?? 50));
  // a Plan and a workflow run send their own ids
  await (await before("Plan")).click();
  await expect(detail.getByRole("region", { name: "Plan", exact: true })).toContainText("plan-actor");
  await (await before("Quy trình")).click();
  await expect(detail.getByRole("region", { name: "Quy trình", exact: true })).toContainText("run-actor");
  const targets = (await calls(page, /^host_audit_list$/)).map((c) => argsOf(c).target).filter(Boolean);
  expect(targets).toEqual(expect.arrayContaining(["gt-1", "pl-1", "wr-1"]));
  for (const c of (await calls(page, /^host_audit_list$/)).filter((x) => "target" in argsOf(x))) expect("item" in argsOf(c)).toBe(false);
});

test("a status longer than the board's pages is reachable page by page from its list", async ({ page }) => {
  test.setTimeout(90_000);
  // every page is cut after 2 cards: todo (7) needs 4 pages, so the third one leaves 1 card beyond the board's pages; done (5) shows its first page only
  const todo = Array.from({ length: 7 }, (_, i) => card(`wi-t${i + 1}`, "todo"));
  const done = Array.from({ length: 5 }, (_, i) => card(`wi-x${i + 1}`, "done"));
  await openViec(page, { viec: { cards: [...todo, ...done], cut: 2 } });
  await expect(cardEl(page, "wi-t1")).toBeVisible();
  await settled(page);
  // Xong: its first page only in the cycle
  const doneReads = (await boards(page)).filter((c) => argsOf(c).status === "done");
  expect(doneReads.length).toBeGreaterThan(0);
  for (const c of doneReads) expect(argsOf(c).before).toBeUndefined();
  await expect(cardEl(page, "wi-x3")).toHaveCount(0);
  // "Cũ hơn" of Xong reads its next page on demand, with the cursor
  await view(page).getByTestId("viec-capped-done").getByRole("button", { name: "Cũ hơn" }).click();
  await expect(cardEl(page, "wi-x3")).toBeVisible({ timeout: 15000 });
  expect((await boards(page)).some((c) => argsOf(c).status === "done" && argsOf(c).before === "wi-x2")).toBe(true);
  // Chưa giao: three pages read, the rest named, the card beyond them not on screen
  const capped = view(page).getByTestId("viec-capped-todo");
  await expect(capped).toContainText("Còn Việc chưa tải");
  await expect(cardEl(page, "wi-t6")).toBeVisible();
  await expect(cardEl(page, "wi-t7")).toHaveCount(0);
  // its "Cũ hơn" opens the list of that status, whose "Cũ hơn" reads the next page of `todo` with `before`
  await capped.getByRole("button", { name: "Cũ hơn" }).click();
  await expect(view(page).getByRole("group", { name: "Kiểu bảng Việc" }).getByRole("button", { name: "Danh sách", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await view(page).getByTestId("viec-capped-todo").getByRole("button", { name: "Cũ hơn" }).click();
  await expect(view(page).getByText("Title t7", { exact: true })).toBeVisible({ timeout: 15000 });
  expect((await boards(page)).some((c) => argsOf(c).status === "todo" && argsOf(c).before === "wi-t6")).toBe(true);
});

test("a Desktop that remembers a host with Việc shows the Việc screen as not ready, never the old board", async ({ page }) => {
  test.setTimeout(120_000);
  // the saved view of a first run: the list layout and the "Cần bạn" filter (the keys of iketerm.viecView are not in the contract)
  await openViec(page, { viec: { cards: [card("wi-a", "todo", {}, { needsYou: true, why: ["failed"] })] } });
  await seg(page, "Kiểu bảng Việc", "Danh sách");
  const filter = view(page).getByRole("button", { name: /^Cần bạn · / });
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("iketerm.viecView"))).not.toBeNull();
  const saved = await page.evaluate(() => localStorage.getItem("iketerm.viecView"));
  await page.close();
  // a launch with the flag and a host that is down
  const p2 = await page.context().newPage();
  await openViec(
    p2,
    { viec: { cards: [card("wi-a", "todo", {}, { needsYou: true, why: ["failed"] })], down: "no_host" }, exec: gh },
    { seen: true, view: saved },
  );
  await expect(p2.getByTestId("viec-not-ready")).toBeVisible({ timeout: 15000 });
  await expect(p2.locator("[data-column]")).toHaveCount(0);
  await expect(p2.locator("article[data-ticket]")).toHaveCount(0);
  // the layout and the filter saved are the ones shown, and writes are off
  await expect(view(p2).getByRole("group", { name: "Kiểu bảng Việc" }).getByRole("button", { name: "Danh sách", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(view(p2).getByRole("button", { name: /^Cần bạn · / })).toHaveAttribute("aria-pressed", "true");
  await expect(p2.getByRole("button", { name: "Việc mới…" })).toBeDisabled();
  // a page answered: the flag stays and the board shows
  await setViec(p2, { down: undefined });
  await expect(p2.getByTestId("viec-not-ready")).toHaveCount(0, { timeout: 20000 });
  await expect(view(p2).getByText("Title a", { exact: true })).toBeVisible();
  expect(await p2.evaluate(() => localStorage.getItem("iketerm.viecSeen"))).toBe("1");
  // a null board answer clears the flag and the old boards come back
  await setViec(p2, { board: "null" });
  await expect(p2.getByTestId("viec-view")).toHaveCount(0, { timeout: 20000 });
  await expect(p2.locator("[data-column]").first()).toBeVisible();
  expect(await p2.evaluate(() => localStorage.getItem("iketerm.viecSeen"))).toBeNull();
});

test("an internal error from the host never brings the old board back", async ({ page }) => {
  test.setTimeout(90_000);
  await openViec(page, { viec: { cards: [card("wi-a", "todo"), card("wi-d", "doing")] }, exec: gh });
  await expect(cardEl(page, "wi-a")).toBeVisible();
  const stillBoard = async () => {
    await expect(view(page)).toBeVisible();
    await expect(cardEl(page, "wi-a")).toBeVisible();
    await expect(cardEl(page, "wi-d")).toBeVisible();
    await expect(page.locator("[data-column]")).toHaveCount(0);
    await expect(page.locator("article[data-ticket]")).toHaveCount(0);
  };
  // a real { code: "internal" }
  await setViec(page, { internal: "object" });
  await expect(page.getByTestId("viec-error")).toContainText("boom", { timeout: 20000 });
  await stillBoard();
  // clear it, then a bare string (the wrapper's fallback)
  await setViec(page, { internal: undefined });
  await expect(page.getByTestId("viec-error")).toHaveCount(0, { timeout: 20000 });
  await setViec(page, { internal: "string" });
  await expect(page.getByTestId("viec-error")).toContainText("boom", { timeout: 20000 });
  await stillBoard();
});

test("a board cycle that fails part way keeps the cards it had", async ({ page }) => {
  test.setTimeout(60_000);
  const cards = [card("wi-a", "todo"), card("wi-d", "doing"), card("wi-r", "review"), card("wi-x", "done")];
  await openViec(page, { viec: { cards } });
  for (const c of cards) await expect(cardEl(page, c.item.id)).toBeVisible();
  await settled(page);
  // the second status of a cycle is `doing`: its read fails, the cycle stops there
  await setViec(page, { fail: { "host_item_board:doing": { code: "internal", message: "doing failed" } } });
  const before = (await boards(page)).length;
  await view(page).getByRole("button", { name: "Tải lại bảng Việc" }).click();
  await expect(page.getByTestId("viec-error")).toContainText("doing failed", { timeout: 15000 });
  for (const c of cards) await expect(cardEl(page, c.item.id)).toBeVisible();
  // todo, then doing; nothing after it, review included, until the next cycle
  await expect.poll(async () => (await boards(page)).length).toBe(before + 2);
  await page.waitForTimeout(1500);
  const after = (await boards(page)).slice(before).map((c) => argsOf(c).status);
  expect(after).toEqual(["todo", "doing"]);
});

test("the Việc board narrows to one repo and every card names its repo", async ({ page }) => {
  const cards = [
    card("wi-a", "todo", { repo: "/r/alpha" }),
    card("wi-b", "doing", { repo: "/r/beta" }),
    card("wi-c", "backlog", { repo: "/r/alpha" }),
    card("wi-d", "backlog", { repo: "/r/beta" }),
    card("wi-e", "todo"),
  ];
  await openViec(page, { viec: { cards } });
  await expect(cardEl(page, "wi-a")).toContainText("alpha");
  await expect(cardEl(page, "wi-b")).toContainText("beta");
  await expect(cardEl(page, "wi-e")).not.toContainText(/alpha|beta/);
  await pick(view(page).getByLabel("Repo của Việc"), /alpha/);
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await expect(cardEl(page, "wi-b")).toHaveCount(0);
  await expect(cardEl(page, "wi-e")).toHaveCount(0);
  // the list and the backlog are narrowed too
  await seg(page, "Kiểu bảng Việc", "Danh sách");
  await expect(view(page).getByText("Title a", { exact: true })).toBeVisible();
  await expect(view(page).getByText("Title b", { exact: true })).toHaveCount(0);
  await seg(page, "Kiểu bảng Việc", "Chờ xếp");
  await expect(view(page).getByText("Title c", { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(view(page).getByText("Title d", { exact: true })).toHaveCount(0);
  // the narrowing is on loaded cards: no board call carries a repo
  for (const c of await boards(page)) expect("repo" in argsOf(c)).toBe(false);
});

test("a given card is imported in Chưa giao with its repo and linked to its Lượt giao", async ({ page }) => {
  const store = JSON.stringify({
    version: 1,
    assignments: [{ key: "/r/app|#12", repo: "/r/app", ticket: "#12", at: Date.parse("2026-11-28T09:00:00Z"), how: "fill" }],
    lastWorkflow: {},
    jiraRepo: {},
  });
  await openViec(page, {
    viec: { cards: [] },
    exec: gh,
    assign: store,
    hostTasks: [task("tk-9", "#12", { legacy: { kind: "card", id: "/r/app|#12" } })],
  } as any);
  const dialog = await importDialog(page);
  const withLink = dialog.getByRole("checkbox", { name: "Nối Lượt giao" }).or(dialog.getByRole("switch", { name: "Nối Lượt giao" }));
  await expect(withLink).toBeVisible({ timeout: 10000 });
  if (!(await withLink.isChecked())) await withLink.click();
  await dialog.getByRole("button", { name: "Nhập", exact: true }).click();
  await expect.poll(async () => (await calls(page, /^host_item_(create|link)$/)).length).toBe(2);
  const [create, link] = await calls(page, /^host_item_(create|link)$/);
  expect(create.cmd).toBe("host_item_create");
  expect(argsOf(create)).toMatchObject({ status: "todo", repo: "/r/app" });
  expect(link.cmd).toBe("host_item_link");
  const made: string = await page.evaluate(() => (window as any).__fake.state.viec.cards.at(-1).item.id);
  expect(argsOf(link)).toEqual({ item: made, task: "tk-9" });
});

test("the ticket columns open the editor of the repo picked on the Việc board on a host with column rules", async ({ page }) => {
  // V1-8 (AC33): on a host with the cap `column_rules` "Cột ticket…" opens the editor of the repo picked on the Việc board, not the old dialog
  await openViec(page, {
    viec: { cards: [card("wi-a", "todo", { repo: "/r/app" }), card("wi-o", "todo", { repo: "/r/other" })] },
    columnRules: true,
    rules: [],
    exec: gh,
    recent: ["/r/app", "/r/other"],
  } as any);
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  const aside = page.getByRole("complementary", { name: "Bộ lọc ticket" });
  await expect(aside.getByRole("button", { name: "Cột…", exact: true })).toHaveCount(0);
  const columns = aside.getByRole("button", { name: "Cột ticket…", exact: true });
  // no repo is picked on the board (Mọi repo): there is nothing to edit
  await expect(columns).toBeDisabled();
  // the repo picked on the board, not the ticket list's own folder picker, is the one edited
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Việc", exact: true }).click();
  await pick(view(page).getByLabel("Repo của Việc"), /other/);
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  await expect(columns).toBeEnabled();
  await columns.click();
  const dialog = page.getByRole("dialog", { name: "Cột của repo other" });
  await expect(dialog.getByRole("textbox", { name: "Tên cột Đang làm" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Khôi phục bộ mẫu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm cột" })).toHaveCount(0);
});

test("the ticket columns stay editable on a host with Việc", async ({ page }) => {
  // two open repos: "Cột ticket…" needs one picked
  await openViec(page, { viec: { cards: [card("wi-a", "todo")] }, exec: gh, recent: ["/r/app", "/r/other"] } as any);
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  const aside = page.getByRole("complementary", { name: "Bộ lọc ticket" });
  await expect(aside.getByRole("button", { name: "Cột…", exact: true })).toHaveCount(0);
  const columns = aside.getByRole("button", { name: "Cột ticket…", exact: true });
  await expect(columns).toBeDisabled();
  await pick(aside.getByLabel("Repo", { exact: true }), "app");
  await expect(columns).toBeEnabled();
  await columns.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("region", { name: "Đang làm" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Thêm cột" })).toBeVisible();
});

test("the Việc tab has no ticket count on a host with Việc", async ({ page }) => {
  // the same tickets without the caps: the tab counts them once read
  await open(page, { exec: gh });
  await expect(page.locator('[data-ticket="#12"]').first()).toBeVisible({ timeout: 15000 });
  const views = page.getByRole("group", { name: "Cách xem", exact: true });
  await expect(views.getByTestId("view-count-tasks")).toHaveText("1", { timeout: 15000 });
  // on a host with Việc, in a page of its own
  const p2 = await page.context().newPage();
  await openViec(p2, { viec: { cards: [card("wi-a", "todo")] }, exec: gh });
  await expect
    .poll(async () => (await callsTo(p2, "monitor_exec")).some((c) => c.args.argv.slice(0, 3).join(" ") === "gh issue list"), { timeout: 15000 })
    .toBe(true);
  await page.waitForTimeout(1000);
  await expect(p2.getByRole("group", { name: "Cách xem", exact: true }).getByTestId("view-count-tasks")).toHaveCount(0);
});

test("the old board's status dialog closes when the host turns out to have Việc", async ({ page }) => {
  test.setTimeout(75_000);
  const colOf = (id: string, name: string, over: object = {}) => ({
    id,
    name,
    role: null,
    statuses: [],
    handler: { kind: "none" },
    setStatus: "",
    auto: false,
    max: 2,
    ...over,
  });
  const cols = [colOf("todo", "Chưa giao", { role: "todo" }), colOf("done", "Xong", { role: "done", setStatus: "closed" })];
  const fw = JSON.stringify({ version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [], boards: { "/r/app": cols } });
  const store = JSON.stringify({ version: 1, assignments: [], lastWorkflow: {}, jiraRepo: {}, statusWrites: true });
  const issues = [
    { number: 12, title: "Crash khi tải file lớn", url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [] },
    { number: 13, title: "Bộ lọc ngày lệch múi giờ", url: "https://github.com/o/r/issues/13", state: "OPEN", labels: [] },
  ];
  // caps unknown: the board reads are rejected with `internal`, so the old ticket board shows
  await open(page, { viec: { cards: [], internal: "object" }, exec: { ...gh, "issue list": issues }, framework: fw, assign: store } as any);
  const board = page.getByRole("region", { name: "Bảng việc" });
  await expect(board.locator('[data-ticket="#13"]')).toBeVisible({ timeout: 15000 });
  await board.locator('[data-ticket="#13"]').dragTo(board.getByRole("region", { name: "Xong", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Xác nhận và chạy" })).toBeVisible();
  // the host turns out to have Việc: the probe answers a page, the dialog closes without running its write, the Việc board shows
  await setFake(page, { viec: { cards: [card("wi-a", "todo")] } });
  await expect(view(page)).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await callsTo(page, "monitor_exec")).filter((c) => c.args.argv.includes("close"))).toEqual([]);
});

test("a ticket already imported is not imported twice", async ({ page }) => {
  const imported = card("wi-a", "todo", { repo: "/r/app", source: { tracker: "github", key: "#12", url: "https://github.com/o/r/issues/12" } });
  const store = JSON.stringify({
    version: 1,
    assignments: [{ key: "/r/app|#12", repo: "/r/app", ticket: "#12", at: Date.parse("2026-11-28T09:00:00Z"), how: "fill" }],
    lastWorkflow: {},
    jiraRepo: {},
  });
  await openViec(page, {
    viec: { cards: [imported] },
    exec: gh,
    assign: store,
    hostTasks: [task("tk-9", "#12", { legacy: { kind: "card", id: "/r/app|#12" } })],
  } as any);
  const dialog = await importDialog(page);
  // the row says what it became, and offers only the link
  await expect(dialog).toContainText("Đã nhập thành VIEC-A");
  await expect(dialog.getByRole("checkbox", { name: "Nối Lượt giao" }).or(dialog.getByRole("switch", { name: "Nối Lượt giao" }))).toBeVisible();
  const go = dialog.getByRole("button", { name: "Nhập", exact: true });
  if (await go.isEnabled()) await go.click();
  await page.waitForTimeout(800);
  expect(await calls(page, /^host_item_create$/)).toEqual([]);
});

// ---------- On-demand pages and the audit list (fix round 2 regressions) ----------

/** Four Việc of `status` (ids wi-<x|c>1..4, repo /r/app), pages cut after 2: "Cũ hơn" of the column loads the second page (cards 3 and 4). Returns the key of card 3. */
async function olderCard(page: Page, status: "done" | "cancelled") {
  const p = status === "done" ? "x" : "c";
  const cards = [1, 2, 3, 4].map((i) => card(`wi-${p}${i}`, status, { repo: "/r/app" }));
  await openViec(page, { viec: { cards, cut: 2 }, hostTasks: [task("tk-1", "Lượt giao một")] });
  if (status === "cancelled") await toggle(view(page), "Đã hủy").click();
  await expect(cardEl(page, `wi-${p}1`)).toBeVisible({ timeout: 15000 });
  await settled(page);
  await expect(cardEl(page, `wi-${p}3`)).toHaveCount(0);
  await view(page).getByTestId(`viec-capped-${status}`).getByRole("button", { name: "Cũ hơn" }).click();
  await expect(cardEl(page, `wi-${p}3`)).toBeVisible({ timeout: 15000 });
  return { id: `wi-${p}3`, key: `VIEC-${p.toUpperCase()}3` };
}
/** Waits for a whole read cycle that starts after `since` board calls (a cycle holds at least four reads) and ends. */
async function cycleAfter(page: Page, since: number) {
  await expect.poll(async () => (await boards(page)).length, { timeout: 20000 }).toBeGreaterThanOrEqual(since + 4);
  await settled(page);
}

for (const status of ["done", "cancelled"] as const) {
  test(`a card loaded with "Cũ hơn" in ${WORD[status]} stays on the board after the owner links and unlinks it`, async ({ page }) => {
    test.setTimeout(120_000);
    const { id, key } = await olderCard(page, status);
    // link from the detail
    let detail = await openDetail(page, key);
    let since = (await boards(page)).length;
    await detail.getByRole("button", { name: "Nối Lượt giao…" }).click();
    const dialog = page.getByRole("dialog").last();
    await choose(dialog, "Lượt giao một");
    await dialog
      .getByRole("button", { name: /^Nối( Lượt giao)?$/ })
      .last()
      .click();
    await expect.poll(async () => (await calls(page, /^host_item_link$/)).length).toBe(1);
    await expect(detail.getByRole("region", { name: "Lượt giao" })).toContainText("Lượt giao một", { timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(cardEl(page, id)).toBeVisible();
    await cycleAfter(page, since);
    await expect(cardEl(page, id)).toBeVisible();
    // unlink from the detail
    detail = await openDetail(page, key);
    since = (await boards(page)).length;
    await detail.getByRole("button", { name: "Bỏ nối" }).click();
    await expect.poll(async () => (await calls(page, /^host_item_unlink$/)).length).toBe(1);
    await expect(detail.getByRole("region", { name: "Lượt giao" })).not.toContainText("Lượt giao một", { timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect(cardEl(page, id)).toBeVisible();
    await cycleAfter(page, since);
    await expect(cardEl(page, id)).toBeVisible();
  });

  test(`a card loaded with "Cũ hơn" in ${WORD[status]} stays after "Lưu" in the edit form with nothing changed, and no edit is sent`, async ({ page }) => {
    test.setTimeout(120_000);
    const { id, key } = await olderCard(page, status);
    const since = (await boards(page)).length;
    await menu(page, key, "Sửa…");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Tiêu đề")).toHaveValue(`Title ${id.slice(3)}`);
    await dialog.getByRole("button", { name: "Lưu" }).click();
    await expect(cardEl(page, id)).toBeVisible();
    // leave the form if it is still open, then let a whole cycle pass
    if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
    await cycleAfter(page, since);
    await expect(cardEl(page, id)).toBeVisible();
    expect(await calls(page, /^host_item_edit$/)).toEqual([]);
  });
}

test('"Thêm" in the audit list of a Việc is off while a read is going and works when it ends', async ({ page }) => {
  test.setTimeout(60_000);
  const a = card("wi-a", "doing");
  const rows = Array.from({ length: 260 }, (_, i) => auditRow(i + 1));
  await openViec(page, { viec: { cards: [a], details: { "wi-a": detailOf(a) }, audit: { "wi-a": { rows, flag: flagOk } } } });
  const detail = await openDetail(page, "VIEC-A");
  const more = detail.getByRole("button", { name: "Thêm", exact: true });
  const pages = async () => (await calls(page, /^host_audit_list$/)).filter((c) => argsOf(c).before !== undefined);
  await expect(more).toBeEnabled({ timeout: 10000 });
  expect(await pages()).toEqual([]);
  // the next read is slow: while it goes the button is off and a press asks nothing more
  await setViec(page, { auditDelayMs: 1500 });
  await more.click();
  await expect(more).toBeDisabled();
  await more.click({ force: true });
  await page.waitForTimeout(300);
  expect(await pages()).toHaveLength(1);
  // when it ends the button works again
  await setViec(page, { auditDelayMs: 0 });
  await expect(more).toBeEnabled({ timeout: 10000 });
  await more.click();
  await expect.poll(async () => (await pages()).length).toBe(2);
  expect(argsOf((await pages())[1]).before).toBeLessThan(argsOf((await pages())[0]).before);
});

test('"Tải lại chi tiết" pressed three times while the read is slow sends one read at a time', async ({ page }) => {
  test.setTimeout(60_000);
  await openViec(page, { viec: { cards: [card("wi-a", "doing")] } });
  const detail = await openDetail(page, "VIEC-A");
  const reads = async () => (await calls(page, /^host_item_detail$/)).length;
  await expect(detail.getByRole("button", { name: "Tải lại chi tiết" })).toBeEnabled({ timeout: 10000 });
  const base = await reads();
  await setViec(page, { detailDelayMs: 1500 });
  for (let i = 0; i < 3; i++) await detail.getByRole("button", { name: "Tải lại chi tiết" }).click({ force: true });
  await page.waitForTimeout(400);
  expect(await reads()).toBe(base + 1);
  // the slow read ends, and the presses made while it went did not start another
  await setViec(page, { detailDelayMs: 0 });
  await page.waitForTimeout(2000);
  expect(await reads()).toBe(base + 1);
});

test("a detail read after a write from the card menu shows the new status, not the read that was going before it", async ({ page }) => {
  test.setTimeout(60_000);
  await openViec(page, { viec: { cards: [card("wi-a", "doing")] } });
  // the first read of the detail is slow and holds the status as it was
  await setViec(page, { detailDelayMs: 2500 });
  await openDetail(page, "VIEC-A");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viec-detail")).toHaveCount(0);
  await menu(page, "VIEC-A", "Chuyển sang Chờ duyệt");
  await expect.poll(async () => (await calls(page, /^host_item_move$/)).length).toBe(1);
  await setViec(page, { detailDelayMs: 0 });
  const detail = await openDetail(page, "VIEC-A");
  await expect(detail).toContainText("Chờ duyệt", { timeout: 10000 });
  await page.waitForTimeout(3000);
  await expect(detail).toContainText("Chờ duyệt");
});

// IKE-448: "Hủy" in a card's menu stays immediate; the button of its notice is "Mở lại", named "Hoàn tác" where it goes back to where the Việc was.
const notice = (page: Page, text: string) => page.locator("#toasts").getByRole("status").filter({ hasText: text });
const undo = (page: Page, key: string) => notice(page, `Đã hủy ${key}`).getByRole("button", { name: "Hoàn tác" });
const moveArgsSent = async (page: Page) => (await calls(page, /^host_item_move$/)).map(argsOf);

test("IKE-448: Hủy is immediate, its notice takes no focus, and Hoàn tác is reached by keyboard and reopens into Chưa giao", async ({ page, browserName }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo")] } });
  await menu(page, "VIEC-A", "Hủy");
  await expect(notice(page, "Đã hủy VIEC-A")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#toasts :focus")).toHaveCount(0);
  const button = undo(page, "VIEC-A");
  for (let i = 0; i < 80 && !(await button.evaluate((b) => b === document.activeElement)); i++)
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(0);
  await expect(col(page, "todo").locator('[data-id="wi-a"]')).toBeVisible();
  expect(await moveArgsSent(page)).toEqual([
    { id: "wi-a", to: "cancelled", shownStatus: "todo", shownRev: 1 },
    { id: "wi-a", to: "todo", shownStatus: "cancelled", shownRev: 2 },
  ]);
});

test("IKE-448: a refused Hủy raises no notice; a refused Hoàn tác says the host's sentence and forces nothing", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo")], fail: { host_item_move: { code: "exists", message: "Việc đã đổi; hãy xem lại" } } } });
  await menu(page, "VIEC-A", "Hủy");
  await expect(page.getByTestId("viec-refusal")).toContainText("Việc đã đổi");
  await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(0);
  await menu(page, "VIEC-A", "Hủy");
  await expect(undo(page, "VIEC-A")).toBeVisible();
  await page.evaluate(() => ((window as any).__fake.state.viec.fail = { host_item_move: { code: "exists", message: "Việc này đã mở lại rồi" } }));
  await undo(page, "VIEC-A").click();
  await expect(page.locator("#toasts").getByRole("alert")).toContainText("Việc này đã mở lại rồi");
  await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(0);
  expect(await moveArgsSent(page)).toHaveLength(3);
});

test("IKE-448: two cancels keep two notices; the same Việc cancelled again keeps the newer one", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo"), card("wi-d", "todo")] } });
  await toggle(view(page), "Đã hủy").click();
  await menu(page, "VIEC-A", "Hủy");
  await expect(undo(page, "VIEC-A")).toBeVisible();
  await menu(page, "VIEC-D", "Hủy");
  await expect(undo(page, "VIEC-D")).toBeVisible();
  await expect(undo(page, "VIEC-A")).toBeVisible();
  // reopened by the menu while the first notice stands, then cancelled again
  await menu(page, "VIEC-A", "Mở lại");
  await expect(col(page, "todo").locator('[data-id="wi-a"]')).toBeVisible();
  // it has moved again: its notice goes, the other stays
  await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(0);
  await expect(undo(page, "VIEC-D")).toBeVisible();
  await menu(page, "VIEC-A", "Hủy");
  await expect.poll(async () => (await moveArgsSent(page)).length).toBe(4);
  await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(1);
  await undo(page, "VIEC-A").click();
  await expect.poll(async () => (await moveArgsSent(page)).at(-1)).toEqual({ id: "wi-a", to: "todo", shownStatus: "cancelled", shownRev: 4 });
  await expect(undo(page, "VIEC-D")).toBeVisible();
});

for (const [from, name] of [
  ["todo", "Hoàn tác"],
  ["doing", "Mở lại"],
  ["review", "Mở lại"],
  ["backlog", null],
] as const)
  test(`IKE-448: the notice of a Việc cancelled from ${from} has ${name ?? "no button"}`, async ({ page }) => {
    await openViec(page, { viec: { cards: [card("wi-a", from)] } });
    if (from === "backlog") await toggle(view(page), "Cột Chờ xếp").click();
    await menu(page, "VIEC-A", "Hủy");
    const said = notice(page, "Đã hủy VIEC-A");
    await expect(said).toBeVisible();
    // the other button closes the notice
    await expect(said.getByRole("button")).toHaveCount(name ? 2 : 1);
    if (!name) return;
    await said.getByRole("button", { name, exact: true }).click();
    await expect.poll(async () => (await moveArgsSent(page)).at(-1)).toEqual({ id: "wi-a", to: "todo", shownStatus: "cancelled", shownRev: 2 });
  });

test("IKE-448: no button where a rule of Chưa giao would start work; a rule that is not armed leaves it", async ({ page }) => {
  const rule = (repo: string, state: string) => ({ repo, status: "todo", workflow: "fix", prompt: "p", rule: "r", state });
  await openViec(page, {
    viec: { cards: [card("wi-a", "todo", { repo: "/r/app" }), card("wi-o", "todo", { repo: "/r/other" })] },
    columnRules: true,
    rules: [rule("/r/app", "armed"), rule("/r/other", "waiting")],
    recent: ["/r/app", "/r/other"],
  } as any);
  await expect.poll(async () => (await calls(page, /^host_column_rule_list$/)).length).toBeGreaterThan(0);
  await menu(page, "VIEC-A", "Hủy");
  await expect(notice(page, "Đã hủy VIEC-A")).toBeVisible();
  await expect(notice(page, "Đã hủy VIEC-A").getByRole("button")).toHaveCount(1);
  await menu(page, "VIEC-O", "Hủy");
  await expect(undo(page, "VIEC-O")).toBeVisible();
});

test("IKE-448: no button while the rules of a host that has them are not read, and one once they are", async ({ page }) => {
  await openViec(page, {
    viec: { cards: [card("wi-a", "todo", { repo: "/r/app" }), card("wi-o", "todo", { repo: "/r/app" })] },
    columnRules: true,
    rules: [],
    ruleListFail: { code: "internal", message: "boom" },
    recent: ["/r/app"],
  } as any);
  await expect.poll(async () => (await calls(page, /^host_column_rule_list$/)).length).toBeGreaterThan(0);
  await menu(page, "VIEC-A", "Hủy");
  await expect(notice(page, "Đã hủy VIEC-A")).toBeVisible();
  await expect(notice(page, "Đã hủy VIEC-A").getByRole("button")).toHaveCount(1);
  await page.evaluate(() => ((window as any).__fake.state.ruleListFail = null));
  const before = (await calls(page, /^host_column_rule_list$/)).length;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(async () => (await calls(page, /^host_column_rule_list$/)).length).toBeGreaterThan(before);
  await menu(page, "VIEC-O", "Hủy");
  await expect(undo(page, "VIEC-O")).toBeVisible();
});

for (const by of ["the focus", "the pointer"] as const)
  test(`IKE-448: the 30 seconds do not run out while ${by} is on the notice's button`, async ({ page }) => {
    await page.clock.install();
    await openViec(page, { viec: { cards: [card("wi-a", "todo")] } });
    await menu(page, "VIEC-A", "Hủy");
    const button = undo(page, "VIEC-A");
    await (by === "the focus" ? button.focus() : button.hover());
    await page.clock.runFor(65_000);
    await expect(button).toBeVisible();
    await (by === "the focus" ? button.blur() : page.mouse.move(0, 0));
    await page.clock.runFor(31_000);
    await expect(notice(page, "Đã hủy VIEC-A")).toHaveCount(0);
  });

test("IKE-448: a press on a notice leaves an open dialog and what is typed in it", async ({ page }) => {
  await openViec(page, { viec: { cards: [card("wi-a", "todo"), card("wi-d", "todo")] } });
  await menu(page, "VIEC-A", "Hủy");
  await menu(page, "VIEC-D", "Hủy");
  await expect(undo(page, "VIEC-D")).toBeVisible();
  await view(page).getByRole("button", { name: "Việc mới…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tiêu đề").fill("Đang gõ dở");
  // what closes on a press outside listens on the document: a dialog and a menu for these two, the Agents drawer and the quota box for one each
  await page.evaluate(() => {
    const heard: string[] = ((window as any).__heard = []);
    for (const type of ["pointerdown", "mousedown"]) document.addEventListener(type, () => heard.push(type));
  });
  // a modal dialog hides the rest from the accessibility tree, the notices with it: found by the page's own marks
  const under = (key: string) => page.locator("#toasts [data-toast]").filter({ hasText: `Đã hủy ${key}` });
  await under("VIEC-A").locator("button", { hasText: "Hoàn tác" }).click();
  await expect.poll(async () => (await moveArgsSent(page)).length).toBe(3);
  // the caret has not moved: what is typed next follows what was typed
  await page.keyboard.type(" một");
  await expect(dialog.getByLabel("Tiêu đề")).toHaveValue("Đang gõ dở một");
  await under("VIEC-D").locator('button[aria-label="Đóng"]').click();
  await expect(under("VIEC-D")).toHaveCount(0);
  await page.keyboard.type(" hai");
  await expect(dialog.getByLabel("Tiêu đề")).toHaveValue("Đang gõ dở một hai");
  expect(await page.evaluate(() => (window as any).__heard)).toEqual([]);
});

test("IKE-317: a decider of the phone page reads as the paired phone's name, or a removed one, never as its id", async ({ page }) => {
  const a = card("wi-a", "doing");
  const gate = (id: string, decidedBy: string) => ({
    id,
    task: "tk-1",
    kind: "stage",
    state: "approved",
    execution: null,
    createdAt: T0,
    decidedAt: T0,
    decidedBy,
    run: "wr-1",
    stage: "ship",
  });
  await openViec(page, {
    phoneWeb: { devices: [{ id: "dev-0123456789ab", name: "Pixel của An", createdAt: T0 }] },
    // the list of phones cannot be read at first
    hostFault: { local: { phone_web_status: { error: { code: "internal", message: "no" } } } },
    viec: {
      cards: [a],
      details: { "wi-a": detailOf(a, { gates: [gate("gt-1", "phone:dev-0123456789ab"), gate("gt-2", "phone:dev-ffffffffffff")] }) },
      audit: { "wi-a": { rows: [auditRow(1, { actor: "phone", deciderId: "dev-0123456789ab" })], flag: flagOk } },
    },
  } as any);
  const detail = await openDetail(page, "VIEC-A");
  const gates = detail.getByRole("region", { name: "Gate", exact: true });
  await expect(gates).toContainText("Duyệt bởi bạn, trên điện thoại");
  await expect(detail).not.toContainText("dev-");
  // read again with the detail
  await setFake(page, { hostFault: {} });
  await detail.getByRole("button", { name: "Tải lại chi tiết" }).click();
  await expect(gates).toContainText("Duyệt bởi bạn, trên điện thoại Pixel của An");
  await expect(gates).toContainText("Duyệt bởi bạn, trên điện thoại đã gỡ");
  await expect(detail).toContainText("#1item.movedbạn, trên điện thoại Pixel của An");
  await expect(detail).not.toContainText("dev-");
  // ids looked up are not asked for again when the detail reads again
  const reads = async (cmd: RegExp) => (await calls(page, cmd)).length;
  const [listed, got] = [await reads(/^phone_web_status$/), await reads(/^host_item_detail$/)];
  await detail.getByRole("button", { name: "Tải lại chi tiết" }).click();
  await expect.poll(() => reads(/^host_item_detail$/)).toBeGreaterThan(got);
  await expect(gates).toContainText("Duyệt bởi bạn, trên điện thoại Pixel của An");
  expect(await reads(/^phone_web_status$/)).toBe(listed);
});
