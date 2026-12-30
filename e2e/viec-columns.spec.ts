import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { callsTo, emit, installTauri, setFake, type Call, type Fake } from "./mock";

// V1-8 / IKE-332: the column sets of the Việc board and the column rules on the Desktop (docs/v1-8-column-rules-spec.md, 3.6, 3.9, 3.10, 12.10, 12.15).
// Written from the acceptance criteria and the design. Ids and words relied on, all from the design (12.10) and the sandbox
// `docs/ui-sandbox/2026-12-14-column-rules.html`: testids viec-view, viec-card (data-id), viec-hidden-line, viec-convert-offer; the button "Cột của repo…" (the
// board's header) and "Cột ticket…"; the editor dialog "Cột của repo <repo>" with the inputs "Tên cột <status word>", the buttons
// "Đưa cột <status> lên" / "Đưa cột <status> xuống", "Hiện cột <status>", "Khôi phục bộ mẫu", "Hủy", "Lưu", "Quay lại", "Xác nhận lưu"; the strip "Quy tắc của cột đã ẩn"; a header button whose name starts
// with "Quy tắc của cột" and the box (dialog "Quy tắc của cột <status word>") with "Duyệt", "Lưu", "Tắt", "Xóa" and the labels "Workflow", "Chỉ dẫn của bạn",
// "Số lần chạy tối đa mỗi giờ"; the conversion dialog "Chuyển bộ cột cũ" with "Đóng" and "Xác nhận chuyển"; the card line "Quy tắc không chạy: <reason>".
// Also relied on, from the built UI: testids viec-rule-approve-confirm, rule-per-hour, rule-seconds, rule-custom-perms, conv-per-hour-<i>, conv-seconds-<i>.
// State words are checked in columnRules.check.ts, not here: this file asserts what each state allows through the buttons and the calls.

const T0 = "2026-12-14T09:00:00Z";
const STATUSES = ["backlog", "todo", "doing", "review", "done", "cancelled"];
const WORD: Record<string, string> = { backlog: "Chờ xếp", todo: "Chưa giao", doing: "Đang làm", review: "Chờ duyệt", done: "Xong", cancelled: "Đã hủy" };
const MAIN = "/r/main-app"; // the Việc repo string the host gives
const FOLDER = "/r/app"; // the Desktop's own folder key of `framework.boards`; `mainWorktrees` maps it to MAIN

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
/** A column set of the six statuses (the shape `parseSet` keeps): names by status, the statuses to hide, the order. */
const set = (names: Record<string, string> = {}, hide: string[] = [], order: string[] = STATUSES) =>
  order.map((status) => ({ status, name: names[status] ?? WORD[status], shown: !hide.includes(status) }));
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
const fw = (extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [], ...extra });
const RULE = { perHour: 3, permissions: { allow: ["Read"], deny: [] }, limits: { maxSeconds: 600 } };
const rule = (repo: string, status: string, over: Record<string, unknown> = {}) => ({
  repo,
  status,
  workflow: "fix",
  prompt: "Sửa lỗi theo khóa của Việc",
  rule: RULE,
  state: "waiting",
  ...over,
});
const WORKFLOWS = [{ id: "fix", name: "fix", description: "", stages: 1, steps: 1, builtin: false }];

/** Starts the app on the Agents view, tab "Việc", the board layout. */
async function openViec(page: Page, fake: Fake & Record<string, unknown> = {}) {
  await installTauri(page, fake as Fake);
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(view(page)).toBeVisible({ timeout: 15000 });
}
const view = (page: Page) => page.getByTestId("viec-view");
const region = (page: Page, name: string) => view(page).getByRole("region", { name, exact: true });
const cardEl = (page: Page, id: string) => view(page).locator(`[data-testid="viec-card"][data-id="${id}"]`);
const trigger = (page: Page, key: string) => page.getByRole("button", { name: `Thao tác của ${key}`, exact: true });
/**
 * The board polls and re-renders while a select is opening: a list that closed under the click, or opened before the repo of the cards was in it, is
 * opened again until the option is there (a web-first retry, no sleep). The cards of the board are waited for by the callers first.
 */
async function pick(trig: Locator, option: string | RegExp) {
  const page = trig.page();
  const opt = page.getByRole("option", { name: option });
  await expect(async () => {
    if (!(await opt.isVisible())) {
      await page.keyboard.press("Escape");
      await trig.click();
    }
    await expect(opt).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  await opt.click();
}
const repoPicker = (page: Page) => view(page).getByLabel("Repo của Việc");
/** The calls of the commands matching `re`, in order. */
async function calls(page: Page, re: RegExp): Promise<Call[]> {
  const all: Call[] = await page.evaluate(() => (window as any).__fake.calls);
  return all.filter((c) => re.test(c.cmd));
}
const RULE_WRITES = /^host_column_rule_(save|approve|disable|delete)$/;
const ITEM_WRITES = /^host_item_(create|edit|move|close|block|link|unlink)$/;
const savedFramework = async (page: Page) => JSON.parse(await page.evaluate(() => (window as any).__fake.state.framework));
const fakeState = (page: Page, read: string) => page.evaluate((src) => new Function("s", `return ${src}`)((window as any).__fake.state), read);
/** The window's focus makes the rule list read again (12.10: on mount, on repo change, on focus, after its own writes). */
const refocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
/** Answers the one confirm of "Duyệt" (12.10 F2). */
const confirmApprove = (page: Page, _box: Locator) => page.getByTestId("viec-rule-approve-confirm").click();
const ruleBox = (page: Page, status: string) => page.getByRole("dialog", { name: new RegExp(`^Quy tắc của cột ${WORD[status]}`) });
const openRuleBox = async (page: Page, status: string) => {
  await region(page, WORD[status])
    .getByRole("button", { name: /^Quy tắc của cột/ })
    .click();
  const box = ruleBox(page, status);
  await expect(box).toBeVisible();
  return box;
};

// ---------- AC29 ----------

test("the board shows the picked repo's own column set, the sample set under Mọi repo, and a move by the menu writes the status and revision it showed", async ({
  page,
}) => {
  const cards = [
    card("wi-a1", "todo", { repo: "/r/alpha" }),
    card("wi-a2", "doing", { repo: "/r/alpha" }),
    card("wi-a3", "done", { repo: "/r/alpha" }),
    card("wi-b1", "todo", { repo: "/r/beta" }),
    card("wi-b2", "review", { repo: "/r/beta" }),
  ];
  const viecColumns = {
    "/r/alpha": set({ todo: "Sắp làm", doing: "Đang chạy" }, ["done"]),
    "/r/beta": set({ review: "Kiểm tra", doing: "Làm", todo: "Việc mới" }, [], ["backlog", "review", "doing", "todo", "done", "cancelled"]),
  };
  await openViec(page, { columnRules: true, rules: [], viec: { cards }, framework: fw({ viecColumns }) } as any);

  // under Mọi repo: the sample set, every card in the column of its status, with its repo label
  for (const name of ["Chưa giao", "Đang làm", "Chờ duyệt", "Xong"]) await expect(region(page, name)).toBeVisible();
  await expect(cardEl(page, "wi-a1")).toContainText("alpha");
  await expect(region(page, "Chưa giao").locator('[data-testid="viec-card"]')).toHaveCount(2);
  await expect(region(page, "Chờ duyệt").locator('[data-testid="viec-card"][data-id="wi-b2"]')).toContainText("beta");
  await expect(region(page, "Xong").locator('[data-testid="viec-card"][data-id="wi-a3"]')).toBeVisible();

  // repo A: its names, its hidden Xong, only its cards, each in the column of its status and nowhere else
  await pick(repoPicker(page), /alpha/);
  await expect(region(page, "Sắp làm").locator('[data-testid="viec-card"][data-id="wi-a1"]')).toBeVisible();
  await expect(region(page, "Đang chạy").locator('[data-testid="viec-card"][data-id="wi-a2"]')).toBeVisible();
  await expect(region(page, "Chờ duyệt")).toBeVisible();
  for (const gone of ["Chưa giao", "Đang làm", "Xong"]) await expect(region(page, gone)).toHaveCount(0);
  for (const other of ["wi-a3", "wi-b1", "wi-b2"]) await expect(cardEl(page, other)).toHaveCount(0);
  await expect(view(page).locator('[data-testid="viec-card"]')).toHaveCount(2);

  // a move by the card's menu writes the status and the revision the card showed (G5), once
  await trigger(page, "VIEC-A1").click();
  await page.getByRole("menuitem", { name: "Chuyển sang Đang làm" }).click();
  await expect.poll(async () => (await calls(page, /^host_item_move$/)).length).toBe(1);
  expect((await calls(page, /^host_item_move$/))[0].args.args).toEqual({ id: "wi-a1", to: "doing", shownStatus: "todo", shownRev: 1 });
  await expect(region(page, "Đang chạy").locator('[data-testid="viec-card"][data-id="wi-a1"]')).toBeVisible({ timeout: 15000 });

  // repo B: its own order, its own names, Xong shown
  await pick(repoPicker(page), /beta/);
  const [kiemTra, lam, viecMoi] = await Promise.all(["Kiểm tra", "Làm", "Việc mới"].map((n) => region(page, n).boundingBox()));
  expect(kiemTra!.x).toBeLessThan(lam!.x);
  expect(lam!.x).toBeLessThan(viecMoi!.x);
  await expect(region(page, "Việc mới").locator('[data-testid="viec-card"][data-id="wi-b1"]')).toBeVisible();
  await expect(region(page, "Kiểm tra").locator('[data-testid="viec-card"][data-id="wi-b2"]')).toBeVisible();
  await expect(region(page, "Xong")).toBeVisible();
  await expect(cardEl(page, "wi-a1")).toHaveCount(0);
});

// ---------- AC30 and the strip of AC24 ----------

test("a hidden column moves no Việc and no rule: the board counts the Việc with no column, links to their list, and keeps the armed rule in a strip", async ({
  page,
}) => {
  const cards = [card("wi-a1", "todo", { repo: MAIN }), card("wi-a2", "doing", { repo: MAIN }), card("wi-a3", "doing", { repo: MAIN })];
  await openViec(page, {
    columnRules: true,
    rules: [rule(MAIN, "doing", { state: "armed" })],
    viec: { cards },
    framework: fw({ viecColumns: { [MAIN]: set({}, ["doing"]) } }),
  } as any);
  await pick(repoPicker(page), /main-app/);
  await expect(cardEl(page, "wi-a1")).toBeVisible();
  // no column, so no card of it on the board; the line counts them
  await expect(region(page, "Đang làm")).toHaveCount(0);
  await expect(cardEl(page, "wi-a2")).toHaveCount(0);
  const line = view(page).getByTestId("viec-hidden-line");
  await expect(line).toContainText("2 Việc ở trạng thái không có cột");
  // the armed rule of the hidden column is still in sight, in its strip, with its box
  const strip = view(page).getByLabel("Quy tắc của cột đã ẩn");
  await expect(strip).toBeVisible();
  await expect(strip).toContainText("Đang làm");
  await strip.getByRole("button", { name: /^Quy tắc của cột/ }).click();
  await expect(ruleBox(page, "doing")).toBeVisible();
  await page.keyboard.press("Escape");
  // the card menu of a Việc in a column that is shown still offers the move into the hidden one
  await trigger(page, "VIEC-A1").click();
  await expect(page.getByRole("menuitem", { name: "Chuyển sang Đang làm" })).toBeVisible();
  await page.keyboard.press("Escape");
  // the line's link opens the list filtered to that status and lists both Việc
  await line.getByRole("button", { name: /Đang làm/ }).click();
  await expect(view(page).getByText("Title a2", { exact: true })).toBeVisible();
  await expect(view(page).getByText("Title a3", { exact: true })).toBeVisible();
  await expect(view(page).getByText("Title a1", { exact: true })).toHaveCount(0);
  // nothing was written to the host: no Việc, no rule
  expect(await calls(page, ITEM_WRITES)).toEqual([]);
  expect(await calls(page, RULE_WRITES)).toEqual([]);
});

// ---------- AC31, AC32, and the save confirm of AC30 ----------

test("the column editor writes only the Desktop's file after one confirm, names an armed rule it would hide, and Cột ticket… edits the repo picked on the board", async ({
  page,
}) => {
  const cards = [card("wi-a1", "todo", { repo: "/r/alpha" }), card("wi-a2", "doing", { repo: "/r/alpha" }), card("wi-b1", "todo", { repo: "/r/beta" })];
  const viecColumns = { "/r/alpha": set({ todo: "Của alpha" }), "/r/beta": set({ todo: "Của beta" }) };
  await openViec(page, {
    columnRules: true,
    rules: [rule("/r/alpha", "doing", { state: "armed" })],
    viec: { cards },
    framework: fw({ viecColumns }),
    exec: { "git remote get-url": "git@github.com:o/r.git", "issue list": [] },
  } as any);
  const edit = view(page).getByRole("button", { name: "Cột của repo…", exact: true });

  // Mọi repo: no editor
  await expect(edit).toBeDisabled();
  await pick(repoPicker(page), /alpha/);
  await expect(edit).toBeEnabled();
  await edit.click();
  const dialog = page.getByRole("dialog", { name: /^Cột của repo/ });
  await expect(dialog).toBeVisible();
  for (const status of STATUSES) await expect(dialog.getByRole("textbox", { name: `Tên cột ${WORD[status]}` })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Tên cột Chưa giao" })).toHaveValue("Của alpha");

  // closing changes nothing; the restore returns the sample set (by keyboard: the button takes Enter)
  const before = await page.evaluate(() => (window as any).__fake.state.framework);
  await dialog.getByRole("button", { name: "Khôi phục bộ mẫu" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "Tên cột Chưa giao" })).toHaveValue("Chưa giao");
  await dialog.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__fake.state.framework)).toBe(before);

  // rename, move up and hide Đang làm: one confirm that names the armed rule of that column, then one write of the file and nothing to the host
  await edit.click();
  await dialog.getByRole("textbox", { name: "Tên cột Chưa giao" }).fill("Sắp làm");
  await dialog.getByRole("button", { name: "Đưa cột Chờ duyệt lên" }).click(); // Chờ duyệt goes above Đang làm
  await dialog.getByRole("switch", { name: "Hiện cột Đang làm" }).click();
  await dialog.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(dialog).toContainText("Quy tắc ở cột Đang làm");
  expect((await calls(page, /^framework_save$/)).length).toBe(0); // the confirm comes first
  await dialog.getByRole("button", { name: "Xác nhận lưu" }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await savedFramework(page)).viecColumns;
  const alpha = saved["/r/alpha"];
  expect(alpha.find((c: any) => c.status === "todo")).toEqual({ status: "todo", name: "Sắp làm", shown: true });
  expect(alpha.find((c: any) => c.status === "doing").shown).toBe(false);
  expect(alpha.map((c: any) => c.status).indexOf("review")).toBeLessThan(alpha.map((c: any) => c.status).indexOf("doing"));
  expect(saved["/r/beta"]).toEqual(viecColumns["/r/beta"]); // another repo's set is untouched
  expect((await calls(page, /^framework_save$/)).length).toBe(1);
  expect(await calls(page, ITEM_WRITES)).toEqual([]);
  expect(await calls(page, RULE_WRITES)).toEqual([]);
  await expect(region(page, "Sắp làm")).toBeVisible();
  await expect(region(page, "Đang làm")).toHaveCount(0);

  // "Cột ticket…" on a host with the cap opens this editor for the repo picked on the board (beta), not the old dialog and not a stale repo
  await pick(repoPicker(page), /beta/);
  await page.getByRole("group", { name: "Ticket hay Việc" }).getByRole("button", { name: "Ticket", exact: true }).click();
  const aside = page.getByRole("complementary", { name: "Bộ lọc ticket" });
  await aside.getByRole("button", { name: "Cột ticket…", exact: true }).click();
  const second = page.getByRole("dialog", { name: /^Cột của repo/ });
  await expect(second.getByRole("textbox", { name: "Tên cột Chưa giao" })).toHaveValue("Của beta");
  await expect(page.getByRole("button", { name: "Thêm cột" })).toHaveCount(0);
  expect((await calls(page, /^framework_save$/)).length).toBe(1);
});

// ---------- AC19 and AC24: the rule box ----------

test("the rule box turns the old timer off before it sends the approval, shows the refusal, the fence void and a failed read, and writes no rule under Mọi repo", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const cards = [card("wi-a", "todo", { repo: MAIN }), card("wi-d", "doing", { repo: MAIN }, { ruleRefused: "hour_cap" })];
  const old = [colOf("qa", "Test live", { statuses: ["closed"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true, max: 1 })];
  await openViec(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: WORKFLOWS,
    mainWorktrees: { [FOLDER]: MAIN },
    rules: [
      rule(MAIN, "doing", { refused: { item: "wi-d", reason: "hour_cap", at: T0 } }),
      rule(MAIN, "todo"),
      rule(MAIN, "review", { rule: { ...RULE, limits: { maxSeconds: 600, maxBudgetUsd: 2 } } }),
    ],
    viec: { cards },
    framework: fw({ boards: { [FOLDER]: old } }),
  } as any);
  await pick(repoPicker(page), /main-app/);
  await expect(cardEl(page, "wi-d")).toContainText(/Quy tắc không chạy: \S/);
  const ruleOf = (status: string) => `__fake.state.rules.find(r => r.status === "${status}")`;

  // the header of each startable column offers the box; the box shows the latest refusal under its rule
  for (const status of ["todo", "doing", "review"]) await expect(region(page, WORD[status]).getByRole("button", { name: /^Quy tắc của cột/ })).toBeVisible();
  let box = await openRuleBox(page, "doing");
  await expect(box).toContainText(/Quy tắc không chạy: \S/);
  // permissions that fit none of the three levels: no level is selected and the box says so
  await expect(box.getByTestId("rule-custom-perms")).toContainText("Quyền hiện tại: Tùy chỉnh");
  await expect(box.getByRole("radiogroup", { name: "Các bước được làm gì trong thư mục" }).getByRole("radio", { checked: true })).toHaveCount(0);

  // AC19: the file save fails, so no approval is sent and the rule stays waiting with the error; the second try repeats both, the save first
  await setFake(page, { frameworkSaveFails: "disk full" });
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect(box).toContainText("disk full");
  expect(await calls(page, /^host_column_rule_approve$/)).toEqual([]);
  expect(await fakeState(page, `${ruleOf("doing")}.state`)).toBe("waiting");
  // the rule's hash changes DURING the save of the old columns (another Desktop edited it): the save went through, but no approval is sent, the rule stays
  // waiting, and the box says the old timers are already off
  await setFake(page, { frameworkSaveFails: null, frameworkSaveTouchesRule: { status: "doing", prompt: "Đổi trong lúc lưu" } } as any);
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect(box.getByTestId("viec-rule-retired-note")).toBeVisible();
  expect(await calls(page, /^host_column_rule_approve$/)).toEqual([]);
  expect(await fakeState(page, `${ruleOf("doing")}.state`)).toBe("waiting");
  expect((await calls(page, /^framework_save$/)).length).toBe(2);
  // Duyệt again approves the rule as it is now; the old columns are off, so no second file save, and the note goes once the rule is armed
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(1);
  await expect(box.getByTestId("viec-rule-retired-note")).toHaveCount(0);
  const order = (await page.evaluate(() => (window as any).__fake.calls.map((c: any) => c.cmd))) as string[];
  const approveAt = order.indexOf("host_column_rule_approve");
  const lastSave = order.lastIndexOf("framework_save");
  expect(lastSave).toBeGreaterThan(-1);
  expect(lastSave).toBeLessThan(approveAt);
  const saves = await calls(page, /^framework_save$/);
  expect(saves.length).toBe(2); // the failed one and the one that went through
  const boards = JSON.parse(saves[1].args.json).boards[FOLDER];
  expect(boards).toEqual(old.map((c) => ({ ...c, auto: false }))); // every column of the repo off, every other field as it was
  const sent = (await calls(page, /^host_column_rule_approve$/))[0].args.args;
  expect(sent.id).toBe(await fakeState(page, `${ruleOf("doing")}.id`));
  expect(await fakeState(page, `${ruleOf("doing")}.state`)).toBe("armed");

  // a repo with no old `auto` column left: the next approval sends no file save
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  box = await openRuleBox(page, "todo");
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(2);
  expect((await calls(page, /^framework_save$/)).length).toBe(2);

  // a stale hash: the rule changed after the box read it, the host refuses, the box says so and the rule is not armed
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  box = await openRuleBox(page, "review");
  // a cost limit the host holds is shown as read only; a rule without one shows no such line
  await expect(box.getByTestId("rule-budget")).toContainText("2");
  await page.evaluate(() => ((window as any).__fake.state.rules.find((r: any) => r.status === "review").prompt = "Đã đổi từ nơi khác"));
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(3);
  await expect(box).toContainText(/đã đổi/);
  expect(await fakeState(page, `${ruleOf("review")}.state`)).toBe("waiting");

  // the rule changes after the owner opened the confirm: the box says so, the confirm is disabled and nothing is sent
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  box = await openRuleBox(page, "review");
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.getByTestId("viec-rule-approve-confirm")).toBeEnabled();
  await page.evaluate(() => ((window as any).__fake.state.rules.find((r: any) => r.status === "review").prompt = "Đổi lần nữa"));
  await refocus(page);
  await expect(box.getByTestId("viec-rule-changed")).toBeVisible();
  await expect(page.getByTestId("viec-rule-approve-confirm")).toBeDisabled();
  expect((await calls(page, /^host_column_rule_approve$/)).length).toBe(3);

  // a fence void shows V1-7's sentence, and Duyệt approves again (no file save: no old auto column is left)
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await page.evaluate(() => ((window as any).__fake.state.rules.find((r: any) => r.status === "doing").void = "fence"));
  await refocus(page);
  box = await openRuleBox(page, "doing");
  await expect(box).toContainText("Quy tắc mất hiệu lực: host đã được rào, duyệt lại");
  await expect(box.getByTestId("rule-budget")).toHaveCount(0);
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await confirmApprove(page, box);
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(4);
  await expect.poll(() => fakeState(page, `${ruleOf("doing")}.state`)).toBe("armed");
  expect(await fakeState(page, `${ruleOf("doing")}.void`)).toBeUndefined();
  expect((await calls(page, /^framework_save$/)).length).toBe(2);

  // a failed read is one error line, not an empty box
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await setFake(page, { ruleListFail: { code: "internal", message: "host không trả lời" } });
  await refocus(page);
  box = await openRuleBox(page, "doing");
  await expect(box).toContainText("host không trả lời");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await setFake(page, { ruleListFail: null });

  // Mọi repo: the headers are read-only, no rule is written there
  const writes = (await calls(page, RULE_WRITES)).length;
  await pick(repoPicker(page), /Mọi repo/);
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await expect(view(page).getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: "Cột của repo…", exact: true })).toBeDisabled();
  expect((await calls(page, RULE_WRITES)).length).toBe(writes);
});

test("the approval of a rule says what a run can cost only when a step of its workflow tries again", async ({ page }) => {
  const step = (retry?: object) => ({ id: "code", role: "dev", task: "t", ...(retry && { retry }) });
  const copy = (id: string, ...steps: object[]) => ({
    id,
    name: id,
    description: "",
    stages: steps.map((s, i) => ({ id: `s${i}`, name: `S${i}`, arrangement: "sequence", mode: "auto", steps: [s], fixLoop: null, gate: "" })),
  });
  await openViec(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: WORKFLOWS,
    mainWorktrees: { [FOLDER]: MAIN },
    hostCopies: {
      local: {
        retries: true,
        workflows: { fix: copy("fix", step({ extra: 2, wait: 0 }), step({ extra: 1, wait: 0 })), plain: copy("plain", step()) },
      },
    },
    rules: [rule(MAIN, "doing"), rule(MAIN, "review", { workflow: "plain" })],
    viec: { cards: [card("wi-a", "todo", { repo: MAIN })] },
  } as any);
  await pick(repoPicker(page), /main-app/);

  let box = await openRuleBox(page, "doing");
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(box.getByTestId("retry-cost")).toHaveText("Có bước tự thử lại: một lần chạy có thể tốn gấp tới 3 lần.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);

  box = await openRuleBox(page, "review");
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(box.getByTestId("viec-rule-confirm-note")).toBeVisible();
  await expect.poll(async () => (await calls(page, /^host_workflow_look$/)).map((c) => c.args.args.id)).toContain("plain");
  await expect(box.getByTestId("retry-cost")).toHaveCount(0);
});

test("an approval of a rule says it does not know the retries while the workflow is not read, and reads again when the rules do", async ({ page }) => {
  const step = { id: "code", role: "dev", task: "t", retry: { extra: 1, wait: 0 } };
  const stage = { id: "s", name: "S", arrangement: "sequence", mode: "auto", steps: [step], fixLoop: null, gate: "" };
  await openViec(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: WORKFLOWS,
    mainWorktrees: { [FOLDER]: MAIN },
    hostCopies: { local: { slow: true } },
    rules: [rule(MAIN, "doing")],
    viec: { cards: [card("wi-a", "todo", { repo: MAIN })] },
  } as any);
  await pick(repoPicker(page), /main-app/);
  const unknown = "Chưa biết quy trình có bước tự thử lại hay không.";
  const approve = async () => {
    const box = await openRuleBox(page, "doing");
    await box.getByRole("button", { name: "Duyệt", exact: true }).click();
    return box;
  };

  // being read: said, and approving stays possible
  let box = await approve();
  await expect(box.getByTestId("retry-cost")).toHaveText(unknown);
  await expect(page.getByTestId("viec-rule-approve-confirm")).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);

  // could not be read: the same words, until the rules are read again
  await setFake(page, { hostCopies: { local: { fail: { code: "internal", message: "no" } } } });
  const reads = async () => (await calls(page, /^host_workflow_look$/)).length;
  const before = await reads();
  box = await approve();
  await expect.poll(reads).toBeGreaterThan(before); // this one was refused at once
  await expect(box.getByTestId("retry-cost")).toHaveText(unknown);
  await setFake(page, { hostCopies: { local: { workflows: { fix: { id: "fix", name: "fix", description: "", stages: [stage] } } } } });
  await refocus(page);
  await expect(box.getByTestId("retry-cost")).toHaveText("Có bước tự thử lại: một lần chạy có thể tốn gấp tới 2 lần.");
});

// ---------- AC23 and AC32: the conversion ----------

test("the conversion dialog opens on the owner's action, changes nothing when closed, and on confirm saves the rules, the set and auto off in one file save before it approves", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const old = [
    colOf("c1", "Đang làm cũ", {
      role: "doing",
      statuses: ["open"],
      handler: { kind: "workflow", choice: { source: "iketerm", id: "fix" }, stage: null },
      auto: true,
    }),
    colOf("c2", "Kiểm tra", { role: "review", handler: { kind: "prompt", text: "gõ chỉ dẫn" }, auto: true }),
    colOf("c3", "Xong cũ", { role: "done", setStatus: "closed" }),
    colOf("c4", "QA", { statuses: ["In QA"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true }),
    colOf("c5", "Chờ review", { role: "review" }),
  ];
  // a second repo whose old set has two auto columns of one role (V1-9 bug 1) and two with no role
  const FOLDER2 = "/r/other";
  const MAIN2 = "/r/other-app";
  const auto = (id: string, name: string, role: string | null) =>
    colOf(id, name, { role, handler: { kind: "workflow", choice: { source: "iketerm", id: "fix" }, stage: null }, auto: true });
  const old2 = [auto("d1", "Duyệt A", "review"), auto("d2", "Duyệt B", "review"), auto("d3", "Tự A", null), auto("d4", "Tự B", null)];
  const text = fw({ boards: { [FOLDER]: old, [FOLDER2]: old2 } });
  await openViec(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: WORKFLOWS,
    mainWorktrees: { [FOLDER]: MAIN, [FOLDER2]: MAIN2 },
    rules: [],
    viec: { cards: [card("wi-a", "todo", { repo: MAIN }), card("wi-o", "todo", { repo: MAIN2 })] },
    framework: text,
    hostCopies: {
      local: {
        workflows: {
          fix: {
            id: "fix",
            name: "fix",
            description: "",
            stages: [
              {
                id: "s",
                name: "S",
                arrangement: "sequence",
                mode: "auto",
                steps: [{ id: "a", role: "dev", task: "t", retry: { extra: 1, wait: 0 } }],
                fixLoop: null,
                gate: "",
              },
            ],
          },
        },
      },
    },
  } as any);
  await pick(repoPicker(page), /main-app/);

  // the repo has an old set and no conversion yet: the sample set and the offer
  const offer = view(page).getByTestId("viec-convert-offer");
  await expect(offer).toBeVisible();
  for (const name of ["Chưa giao", "Đang làm", "Chờ duyệt", "Xong"]) await expect(region(page, name)).toBeVisible();
  await expect(region(page, "Kiểm tra")).toHaveCount(0);

  // opened by the owner, it lists each old column with its result and asks the template without guessing it; closing changes nothing
  await offer.getByRole("button", { name: "Chuyển bộ cột cũ…" }).click();
  const dialog = page.getByRole("dialog", { name: "Chuyển bộ cột cũ" });
  await expect(dialog).toBeVisible();
  for (const name of ["Đang làm cũ", "Kiểm tra", "Xong cũ", "QA", "Chờ review"]) await expect(dialog).toContainText(name);
  await expect(dialog.getByLabel(/Chỉ dẫn của bạn/)).toHaveValue("");
  await dialog.getByRole("button", { name: "Đóng" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__fake.state.framework)).toBe(text);
  expect(await calls(page, RULE_WRITES)).toEqual([]);
  expect(await calls(page, /^framework_save$/)).toEqual([]);

  // confirm, with the file save failing first: the rule is saved, no approval is sent, nothing else is written
  await offer.getByRole("button", { name: "Chuyển bộ cột cũ…" }).click();
  // nothing is guessed: the count and the time limit start empty, and the confirm waits for template, level, time limit and count
  const confirmBtn = dialog.getByRole("button", { name: "Xác nhận chuyển" });
  await expect(dialog.getByTestId("conv-per-hour-0")).toHaveValue("");
  await expect(dialog.getByTestId("conv-seconds-0")).toHaveValue("");
  await expect(confirmBtn).toBeDisabled();
  await dialog.getByLabel(/Chỉ dẫn của bạn/).fill("Sửa lỗi theo khóa của Việc");
  await dialog
    .getByRole("radiogroup", { name: "Các bước được làm gì trong thư mục" })
    .getByRole("radio", { name: /Cho sửa tệp/ })
    .check();
  await dialog.getByTestId("conv-per-hour-0").fill("3");
  await expect(confirmBtn).toBeDisabled(); // the time limit is still missing
  await dialog.getByTestId("conv-seconds-0").fill("600");
  await expect(confirmBtn).toBeEnabled();
  await expect(dialog.getByTestId("retry-cost").first()).toHaveText("Có bước tự thử lại: một lần chạy có thể tốn gấp tới 2 lần.");
  await setFake(page, { frameworkSaveFails: "disk full" });
  await confirmBtn.click();
  await expect(dialog).toContainText("disk full");
  expect((await calls(page, /^host_column_rule_save$/)).length).toBe(1);
  expect(await calls(page, /^host_column_rule_approve$/)).toEqual([]);
  const first = (await calls(page, /^host_column_rule_save$/))[0].args.args;
  expect(first).toMatchObject({
    repo: MAIN,
    status: "doing",
    workflow: "fix",
    prompt: "Sửa lỗi theo khóa của Việc",
    rule: { perHour: 3, limits: { maxSeconds: 600 } },
  });
  expect(first.id ?? "").toBe("");
  const made: string = await fakeState(page, `s.rules[0].id`);

  // the retry updates the rule it made (the same id), then one file save, then the approval
  await setFake(page, { frameworkSaveFails: null });
  await confirmBtn.click();
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(1);
  const saves = await calls(page, /^host_column_rule_save$/);
  expect(saves.length).toBe(2);
  expect(saves[1].args.args.id).toBe(made);
  expect(await fakeState(page, `s.rules.length`)).toBe(1);
  const order = (await page.evaluate(() => (window as any).__fake.calls.map((c: any) => c.cmd))) as string[];
  expect(order.lastIndexOf("host_column_rule_save")).toBeLessThan(order.lastIndexOf("framework_save"));
  expect(order.lastIndexOf("framework_save")).toBeLessThan(order.indexOf("host_column_rule_approve"));
  expect((await calls(page, /^host_column_rule_approve$/))[0].args.args.id).toBe(made);
  expect(await fakeState(page, `s.rules[0].state`)).toBe("armed");

  // the one file save holds the converted set and every old column with auto off, the rest as it was
  const file = JSON.parse(await page.evaluate(() => (window as any).__fake.state.framework));
  expect(file.boards[FOLDER]).toEqual(old.map((c) => ({ ...c, auto: false })));
  const converted: { status: string; name: string; shown: boolean }[] = file.viecColumns[MAIN];
  const by = (s: string) => converted.find((c) => c.status === s)!;
  expect(by("doing")).toMatchObject({ name: "Đang làm cũ", shown: true });
  expect(by("review")).toMatchObject({ name: "Kiểm tra", shown: true }); // the first column of the role wins; "Chờ review" is not converted
  expect(by("done")).toMatchObject({ name: "Xong cũ", shown: true });
  expect(by("todo").shown).toBe(false); // a status the old set had no column for is added hidden
  expect(converted.length).toBe(6);
  // the offer is gone and the board shows the converted set
  await expect(dialog).toHaveCount(0);
  await expect(view(page).getByTestId("viec-convert-offer")).toHaveCount(0);
  await expect(region(page, "Kiểm tra")).toBeVisible();

  // the second repo: two auto columns of the role review would make two rules for one status, and the host keeps one per status (V1-9 bug 1)
  const savesBefore = (await calls(page, /^host_column_rule_save$/)).length;
  const approvesBefore = (await calls(page, /^host_column_rule_approve$/)).length;
  await pick(repoPicker(page), /other-app/);
  await expect(cardEl(page, "wi-o")).toBeVisible();
  await view(page).getByTestId("viec-convert-offer").getByRole("button", { name: "Chuyển bộ cột cũ…" }).click();
  const dialog2 = page.getByRole("dialog", { name: "Chuyển bộ cột cũ" });
  await expect(dialog2).toBeVisible();
  const ruleCard = (name: string) => dialog2.getByRole("region", { name: `Quy tắc từ cột ${name}`, exact: true });
  // neither colliding column is converted: each line names the other one and says the owner makes that rule by hand, and neither has a form
  await expect(ruleCard("Duyệt A")).toContainText(
    "Không chuyển: cột Duyệt B cũng thành quy tắc cho cùng một trạng thái, mà mỗi trạng thái chỉ có một quy tắc. Bạn tự làm một quy tắc cho trạng thái đó.",
  );
  await expect(ruleCard("Duyệt B")).toContainText(
    "Không chuyển: cột Duyệt A cũng thành quy tắc cho cùng một trạng thái, mà mỗi trạng thái chỉ có một quy tắc. Bạn tự làm một quy tắc cho trạng thái đó.",
  );
  await expect(ruleCard("Duyệt A").getByLabel("Chỉ dẫn của bạn")).toHaveCount(0);
  await expect(ruleCard("Duyệt B").getByLabel("Chỉ dẫn của bạn")).toHaveCount(0);

  // the two columns with no role: the owner picks the status. The same status for both marks both and keeps the confirm off
  const confirm2 = dialog2.getByRole("button", { name: "Xác nhận chuyển" });
  const clashText = "Một cột khác trong lần chuyển này đã có trạng thái này. Chọn trạng thái khác hoặc bỏ qua cột này.";
  // `pick` would press Escape and close the dialog: here the list is opened by one click on the trigger
  const setStatus = async (name: string, word: string) => {
    await ruleCard(name)
      .getByRole("combobox", { name: `Trạng thái của quy tắc từ cột ${name}` })
      .click();
    await page.getByRole("option", { name: word, exact: true }).click();
  };
  const fillRule = async (name: string) => {
    const c = ruleCard(name);
    await c.getByLabel("Chỉ dẫn của bạn").fill("Sửa lỗi theo khóa của Việc");
    await c
      .getByRole("radiogroup", { name: "Các bước được làm gì trong thư mục" })
      .getByRole("radio", { name: /Cho sửa tệp/ })
      .check();
    await c.locator('[data-testid^="conv-per-hour-"]').fill("3");
    await c.locator('[data-testid^="conv-seconds-"]').fill("600");
  };
  await setStatus("Tự A", "Đang làm");
  await fillRule("Tự A");
  await setStatus("Tự B", "Đang làm");
  await fillRule("Tự B");
  await expect(ruleCard("Tự A")).toContainText(clashText);
  await expect(ruleCard("Tự B")).toContainText(clashText);
  await expect(confirm2).toBeDisabled();
  expect((await calls(page, /^host_column_rule_save$/)).length).toBe(savesBefore);

  // another status for the second one lifts the mark and the confirm waits no more
  await setStatus("Tự B", "Chưa giao");
  await expect(ruleCard("Tự A")).not.toContainText(clashText);
  await expect(ruleCard("Tự B")).not.toContainText(clashText);
  await expect(confirm2).toBeEnabled();
  await confirm2.click();
  await expect(dialog2).toHaveCount(0);

  // only the two rules of the owner's own statuses were saved and approved: nothing for the colliding review columns
  await expect.poll(async () => (await calls(page, /^host_column_rule_approve$/)).length).toBe(approvesBefore + 2);
  const newSaves = (await calls(page, /^host_column_rule_save$/)).slice(savesBefore).map((c) => `${c.args.args.repo} ${c.args.args.status}`);
  expect(newSaves.sort()).toEqual([`${MAIN2} doing`, `${MAIN2} todo`]);
  expect(await fakeState(page, `s.rules.filter((r) => r.repo === ${JSON.stringify(MAIN2)}).map((r) => r.status).sort()`)).toEqual(["doing", "todo"]);
});

// ---------- AC24: a host without the cap ----------

test("a host without column rules shows no column set, no rule box and no offer", async ({ page }) => {
  const old = [colOf("qa", "Test live", { statuses: ["closed"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true })];
  await openViec(page, {
    mainWorktrees: { [FOLDER]: MAIN },
    viec: { cards: [card("wi-a", "todo", { repo: MAIN }), card("wi-d", "doing", { repo: MAIN })] },
    framework: fw({ boards: { [FOLDER]: old } }),
  } as any);
  await pick(repoPicker(page), /main-app/);
  await expect(cardEl(page, "wi-a")).toBeVisible();
  await expect(view(page).getByTestId("viec-convert-offer")).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: "Cột của repo…" })).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: /^Quy tắc của cột/ })).toHaveCount(0);
  await expect(view(page).getByLabel("Quy tắc của cột đã ẩn")).toHaveCount(0);
  expect(await calls(page, RULE_WRITES)).toEqual([]);
});

// ---------- AC20: the retirement of the Desktop's timer ----------

/** The monitor's own read of the issues and the ticket list's read differ in `--json`: the monitor asks for comments, the ticket list for updatedAt. */
const monitorReads = async (page: Page) => (await calls(page, /^monitor_exec$/)).filter((c) => c.args.argv.join(" ").includes("comments,author")).length;
const ticketReads = async (page: Page) => (await calls(page, /^monitor_exec$/)).filter((c) => c.args.argv.join(" ").includes("updatedAt")).length;
const issue = (n: number, state: string) => ({
  number: n,
  title: `Issue ${n}`,
  url: `https://github.com/o/r/issues/${n}`,
  state,
  labels: [],
  comments: [],
  author: { login: "x" },
});
const GH = { "git remote get-url": "git@github.com:o/r.git" };
const MONITOR = {
  id: "m1",
  name: "Issues",
  repo: FOLDER,
  kind: "issue",
  tool: "github",
  params: { events: "new" },
  everySec: 15,
  on: true,
  target: null,
  deliver: "inbox",
  whenClosed: "hold",
  template: "{{events}}",
};
/** The app with an auto column and a monitor that makes the Desktop re-read the tickets every 15 s (the one thing that does: useTickets has no timer). */
async function bootTimer(page: Page, extra: Fake & Record<string, unknown> = {}) {
  await page.clock.install();
  const cols = [
    colOf("todo", "Chưa giao", { role: "todo", statuses: ["open"] }),
    colOf("qa", "Test live", { statuses: ["closed"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true, max: 1 }),
  ];
  await installTauri(page, {
    exec: { ...GH, "issue list": [issue(12, "OPEN"), issue(13, "OPEN")] },
    framework: fw({ boards: { [FOLDER]: cols } }),
    monitorsJson: JSON.stringify({
      monitors: [MONITOR],
      snapshots: { m1: { "#12": { state: "|0", title: "#12 Issue 12" }, "#13": { state: "|0", title: "#13 Issue 13" } } },
      lastRun: {},
      errors: {},
      events: [],
      inbox: [],
    }),
    ...extra,
  } as Fake);
  await page.addInitScript(() => localStorage.getItem("iketerm.agentsLayout") ?? localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  // the monitor's first tick (3 s after the app opens) is the anchor that time moves
  await expect.poll(() => monitorReads(page), { timeout: 20000 }).toBeGreaterThan(0);
}
const closeBoth = (page: Page) => setFake(page, { exec: { ...GH, "issue list": [issue(12, "CLOSED"), issue(13, "CLOSED")] } });
/** One jump of the clock past the monitor's 15 s, then waits until the monitor has run on it. */
async function tick(page: Page) {
  const before = await monitorReads(page);
  await page.clock.fastForward(16_000);
  await expect.poll(() => monitorReads(page), { timeout: 20000 }).toBeGreaterThan(before);
}
/** What the old timer does when it fires: a worktree and a tab for the ticket, a typed prompt or a run. */
const timerWork = async (page: Page) => ({
  worktrees: (await callsTo(page, "worktree_add")).length,
  runs: (await callsTo(page, "wfrun_start")).length,
  writes: (await callsTo(page, "pty_write")).length,
  tickets: await ticketReads(page),
});

test("a host up without column rules still runs the tracker timer: one ticket moved into an auto column is acted on", async ({ page }) => {
  test.setTimeout(60_000);
  await bootTimer(page);
  await expect.poll(() => ticketReads(page), { timeout: 20000 }).toBeGreaterThan(0);
  expect((await timerWork(page)).worktrees).toBe(0);
  await closeBoth(page);
  await tick(page);
  await expect.poll(async () => (await callsTo(page, "worktree_add")).length, { timeout: 20000 }).toBe(1); // the column's cap of 1 lets one through
  expect((await callsTo(page, "worktree_add"))[0].args.auto).toBe(true);
});

test("a host with column rules runs no tracker timer: no ticket read for it, no run, no typing, no worktree", async ({ page }) => {
  test.setTimeout(60_000);
  await bootTimer(page, { columnRules: true, rules: [] });
  const before = await timerWork(page);
  expect(before.tickets).toBe(0);
  await closeBoth(page);
  await tick(page);
  await tick(page); // the second tick comes after any work the first could have started
  expect(await timerWork(page)).toEqual(before);
});

test("a host that is down runs no tracker timer, not even after it once listed column rules", async ({ page }) => {
  test.setTimeout(75_000);
  // down from the start
  await bootTimer(page, { hostDown: "host không chạy được", columnRules: true, rules: [] });
  const before = await timerWork(page);
  expect(before.tickets).toBe(0);
  await closeBoth(page);
  await tick(page);
  await tick(page);
  expect(await timerWork(page)).toEqual(before);
  // the host comes back and lists the cap (the Desktop reads `host_status` again after a recovery) ...
  const recovered = async (hostDown: string | null) => {
    const reads = (await callsTo(page, "host_status")).length;
    const recovers = (await callsTo(page, "host_recover")).length;
    await setFake(page, { hostDown, columnRules: true } as Fake);
    await emit(page, "host-lost", { sessions: [] });
    await page.getByTestId("host-lost-banner").getByRole("button", { name: "Khôi phục" }).click();
    await expect.poll(async () => (await callsTo(page, "host_recover")).length, { timeout: 20000 }).toBeGreaterThan(recovers);
    await expect.poll(async () => (await callsTo(page, "host_status")).length, { timeout: 20000 }).toBeGreaterThan(reads);
  };
  await setFake(page, { exec: { ...GH, "issue list": [issue(12, "OPEN"), issue(13, "OPEN")] } });
  await recovered(null);
  await tick(page);
  // ... then goes down again: the last known cap is kept, the timer stays off
  await setFake(page, { exec: { ...GH, "issue list": [issue(12, "OPEN"), issue(13, "OPEN")] } });
  await recovered("host không chạy được");
  await closeBoth(page);
  await tick(page);
  await tick(page);
  expect(await timerWork(page)).toEqual(before);
});

test("a workflow put from the editor is read again by the column rules, with their list", async ({ page }) => {
  await openViec(page, {
    columnRules: true,
    rules: [],
    viec: { cards: [card("wi-a1", "todo", { repo: MAIN })] },
    framework: fw(),
    hostCopies: { local: {} },
  } as any);
  await pick(repoPicker(page), /main-app/);
  const reads = async (cmd: RegExp) => (await calls(page, cmd)).length;
  await expect.poll(() => reads(/^workflow_list$/)).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Cài đặt" }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: "Phần của Framework" })
    .getByRole("button", { name: /^Quy trình/ })
    .click();
  const before = { flows: await reads(/^workflow_list$/), rules: await reads(/^host_column_rule_list$/) };
  await page.getByTestId("host-copy").getByRole("button", { name: "Lưu lên host" }).click();
  await page.getByTestId("host-copy-yes").click();
  await expect.poll(() => reads(/^workflow_list$/)).toBeGreaterThan(before.flows);
  await expect.poll(() => reads(/^host_column_rule_list$/)).toBeGreaterThan(before.rules);
});

test("a rule that names a workflow with no stage shows it off, and is not approved", async ({ page }) => {
  const BROKEN = { id: "wf-broken", name: "Quy trình mới hơn", description: "", stages: 0, steps: 0, builtin: false };
  await openViec(page, {
    columnRules: true,
    wfWorkflows: [...WORKFLOWS, BROKEN],
    rules: [rule(MAIN, "doing", { workflow: "wf-broken" })],
    viec: { cards: [card("wi-a1", "doing", { repo: MAIN })] },
  } as any);
  await pick(repoPicker(page), /main-app/);
  const box = await openRuleBox(page, "doing");
  const picker = box.getByRole("combobox", { name: "Quy trình" });
  await expect(picker).toContainText("Quy trình mới hơn");
  await expect(box).toContainText("chưa đọc được quy trình này");
  await expect(box.getByTestId("viec-rule-approve")).toBeDisabled();
  await picker.click();
  await expect(page.getByRole("option", { name: /Quy trình mới hơn/ })).toBeDisabled();
  await page.getByRole("option", { name: "fix" }).click();
  await expect(box.getByTestId("viec-rule-save")).toBeEnabled();
  await picker.click();
  await expect(page.getByRole("option")).toHaveText(["fix"]);
});
