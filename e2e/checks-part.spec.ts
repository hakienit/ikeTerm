import { expect, test, type Locator, type Page } from "@playwright/test";
import { t } from "./design-frame";
import { callsTo, emit, installTauri, pushChecks, refuseCalls, setFake, type Fake } from "./mock";

// V4-3 / IKE-428: "Kiểm tra" on the Việc page and the Task view (docs/v4-quality-gates-spec.md AC25 to AC29, section 4, 10.7;
// states and words: docs/ui-sandbox/2026-12-26-checks-on-the-viec.html). Written from the spec before the part exists.
// The mock stores what the test writes; it computes no state, no "Cũ" and no reason. What the host does is Rust's to test.
// Relied on, and nothing else: a section named "Kiểm tra" ("Checks"), one list item per row with the check's name as a text of its
// own, the button words of the draft, "Lệnh và đầu ra" opening a row, and an output box named "Đầu ra" ("Outputs").

const NOW = "2026-12-27T09:00:00Z";
const REPO = "/r/app";
const FOLDER = "/w/app/t1";
const NO_CHECKS = "Repo này chưa có lệnh kiểm tra.";
const OLD_HOST = "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const GONE = "Thư mục đã bị xóa. Đây là kết quả cuối cùng.";
const VOID_CHANGED = "Cần duyệt lại. Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại.";
const VOID_FENCE = "Cần duyệt lại. Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại.";
const WHOLE = "Toàn bộ đầu ra, đã lọc khóa bí mật.";
const NOT_COUNTED = "Danh sách phải duyệt lại, nên kết quả này không còn được tính.";
const UNFENCED = "Lệnh đã chạy với toàn quyền của bạn trên máy đó.";
const PREPARE = "Lệnh chuẩn bị";

// ---- what the host answers

const ago = (seconds: number) => new Date(Date.parse(NOW) - seconds * 1000).toISOString();
type Row = Record<string, unknown> & { id: string; name: string; command: string; state: string };
/** An ended or going row: ended `before` seconds ago after `took` seconds. */
function row(name: string, state: string, over: Record<string, unknown> = {}, before = 200, took = 18): Row {
  const ended = state !== "waiting" && state !== "running";
  return {
    id: `ck-${name || "prepare"}`,
    name,
    command: name ? `npm run ${name}` : "npm ci",
    state,
    askedAt: ago(before + took),
    ...(state === "waiting" ? {} : { fenced: true, startedAt: ago(before + took) }),
    ...(ended ? { endedAt: ago(before), exitCode: state === "passed" ? 0 : 1 } : {}),
    ...over,
  };
}
/** A row nothing ran for: no start, no exit code. */
const refused = (name: string, reason: string, message: string) =>
  row(name, "refused", { reason, message, startedAt: undefined, exitCode: undefined, fenced: undefined });

/** `CheckResults` of a list with one check per entry: its name, its newest row or null, and whether it is required. */
function results(entries: [string, Row | null, boolean?][], over: Record<string, unknown> = {}, listState = "approved") {
  return {
    repo: REPO,
    list: {
      id: "cl-1",
      repo: REPO,
      checks: entries.map(([name, , required]) => ({ name, command: `npm run ${name}`, minutes: 10, required: required ?? true })),
      prepare: "npm ci",
      state: listState,
      ...(listState === "void" ? { void: "changed" } : {}),
      approvedAt: "2026-12-25T09:00:00Z",
    },
    checks: entries.map(([name, run, required]) => ({ name, required: required ?? true, run })),
    prepare: null,
    ...over,
  };
}
/** Passed, failed, "Cũ" and never run: the second frame of the draft. */
const mixed = () =>
  results([
    ["typecheck", row("typecheck", "passed")],
    ["test", row("test", "failed", {}, 200, 42)],
    ["lint", row("lint", "passed", { stale: "content" }, 1500)],
    ["build", null, false],
  ]);

// ---- the world: one Việc of this machine with one Lượt giao in FOLDER

const task = {
  id: "tk-1",
  title: "Làm tròn tổng giỏ hàng",
  prompt: "",
  cwd: FOLDER,
  repo: REPO,
  desired: "active",
  observed: "succeeded",
  createdAt: ago(3600),
  updatedAt: ago(600),
  legacy: null,
};
const exec = { id: "e1", taskId: "tk-1", attempt: 1, state: "succeeded", observed: "exited", mode: "headless" };
function viec() {
  const item = {
    id: "wi-a",
    key: "VIEC-A",
    type: "task",
    parent: null,
    title: "Title a",
    description: "",
    criteria: "",
    status: "doing",
    rev: 1,
    priority: 0,
    labels: [],
    assignee: null,
    source: null,
    blocked: false,
    blockedReason: null,
    repo: REPO,
    repoId: REPO,
    decidedBy: "desktop",
    deciderId: "d1",
    decidedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const execution = { id: "e1", attempt: 1, observed: "exited", outcome: "succeeded", runPhase: null, failure: null, startedAt: ago(900), endedAt: ago(600) };
  const card = {
    item,
    newest: { task: "tk-1", state: "succeeded", createdAt: ago(3600), execution, run: null },
    linked: 1,
    needsYou: false,
    why: [],
    cost: { usd: 0, runs: 1, costed: 0, pruned: 0 },
    pr: null,
  };
  const tasks = [{ id: "tk-1", title: task.title, desired: "active", state: "succeeded", createdAt: task.createdAt, updatedAt: task.updatedAt }];
  return { cards: [card], details: { "wi-a": { card, tasks, runs: [], plans: [], gates: [], wfruns: [], prs: [], diffTask: null, cut: [] } } };
}
/** `answer`: what `check.results` says of FOLDER. Null is a host with the check lists and no `checks.run` (the flag false). */
const world = (answer: unknown, more: Record<string, unknown> = {}) => ({
  viec: viec(),
  hostTasks: [task],
  executions: { "local/tk-1": [exec] },
  checkLists: { local: { canFence: true, lists: [], results: answer ? { [FOLDER]: answer } : null } },
  ...more,
});

// ---- the app

type Lang = "vi" | "en";
async function boot(page: Page, fake: Record<string, unknown>, lang: Lang = "vi") {
  await page.clock.install({ time: new Date(NOW) });
  await installTauri(page, fake as unknown as Fake);
  await page.addInitScript(
    ([l]) => {
      localStorage.setItem("iketerm.lang", l);
      localStorage.setItem("iketerm.recordsTold", "1");
      localStorage.setItem("iketerm.agentsLayout", "tasks");
      localStorage.setItem("iketerm.tasksLayout", "board");
      localStorage.setItem("iketerm.viecSeen", "1");
    },
    [lang] as const,
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  const w = (s: string) => (lang === "vi" ? s : t(s));
  await page
    .getByRole("group", { name: w("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  return w;
}
const partIn = (scope: Locator, lang: Lang = "vi") => scope.getByRole("region", { name: lang === "vi" ? "Kiểm tra" : "Checks", exact: true });
/** The Việc page; the part on it. */
async function openViec(page: Page, fake: Record<string, unknown>, lang: Lang = "vi") {
  const w = await boot(page, fake, lang);
  await page.getByRole("button", { name: lang === "vi" ? "Thao tác của VIEC-A" : t("Thao tác của {key}").replace("{key}", "VIEC-A"), exact: true }).click();
  await page.getByRole("menuitem", { name: w("Mở chi tiết") }).click();
  const detail = page.getByTestId("viec-detail");
  await expect(detail).toBeVisible();
  return partIn(detail, lang);
}
/** The Task view of the Lượt giao; the part on it. */
async function openTask(page: Page, fake: Record<string, unknown>) {
  await boot(page, fake);
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-1").click();
  return partIn(page.getByTestId("task-detail"));
}

// ---- the part

const rowOf = (part: Locator, name: string) => part.getByRole("listitem").filter({ has: part.page().getByText(name, { exact: true }) });
const word = (scope: Locator, text: string) => scope.getByText(text, { exact: true });
const button = (scope: Locator, name: RegExp | string) => scope.getByRole("button", { name, exact: typeof name === "string" });
const runAll = (part: Locator) => button(part, "Chạy kiểm tra");
const refresh = (part: Locator) => button(part, "Làm mới");
const again = (r: Locator) => button(r, /^Chạy lại/);
const first = (r: Locator) => button(r, /^Chạy(?! lại| kiểm)/);
const stop = (r: Locator) => button(r, /^Dừng/);
const anyRun = (scope: Locator) => button(scope, /^Chạy/);
const fold = (r: Locator) => r.locator("summary, button").filter({ hasText: "Lệnh và đầu ra" });
const output = (r: Locator) => r.getByLabel("Đầu ra", { exact: true });

const argsOf = async (page: Page, cmd: string) => (await callsTo(page, cmd)).map((c) => (c.args as any).args);
const reads = async (page: Page) => (await callsTo(page, "host_check_results")).length;
const allCalls = (page: Page) => page.evaluate(() => (window as any).__fake.calls.length as number);
const put = (page: Page, answer: unknown) =>
  page.evaluate(([f, a]) => void ((window as any).__fake.state.checkLists.local.results[f as string] = a), [FOLDER, answer] as const);

/** Presses a button that reads as off, and nothing is asked of the host. */
async function sendsNothing(page: Page, off: Locator) {
  const before = (await callsTo(page, "host_check_run")).length;
  await off.click({ force: true });
  expect.soft(await callsTo(page, "host_check_run")).toHaveLength(before);
}

// ---- AC25

test("AC25: the Việc page shows every check of the repo with its state word, how long ago and its button, between Lượt giao and Lần chạy", async ({ page }) => {
  const part = await openViec(page, world(mixed()));
  await expect(rowOf(part, "typecheck")).toBeVisible();
  await expect(part.getByRole("listitem")).toHaveCount(4);
  expect
    .soft(
      await page
        .getByTestId("viec-detail")
        .locator("section[aria-label]")
        .evaluateAll((s) => s.slice(0, 3).map((e) => e.getAttribute("aria-label"))),
    )
    .toEqual(["Lượt giao", "Kiểm tra", "Lần chạy"]);
  await expect.soft(part).toContainText("2 bắt buộc chưa đạt");
  await expect.soft(part).toContainText("Theo Lượt giao mới nhất, thư mục t1");

  for (const [name, state, line] of [
    ["typecheck", "Đạt", "18 giây · 3 phút trước"],
    ["test", "Không đạt", "mã thoát 1 · 42 giây · 3 phút trước"],
    ["lint", "Cũ", "lần trước: Đạt · 25 phút trước"],
  ] as const) {
    const r = rowOf(part, name);
    await expect.soft(word(r, state), name).toBeVisible();
    await expect.soft(r, name).toContainText(line);
    await expect.soft(again(r), name).toBeEnabled();
  }
  const never = rowOf(part, "build");
  await expect.soft(word(never, "Chưa chạy")).toBeVisible();
  await expect.soft(never).toContainText("không bắt buộc");
  await expect.soft(first(never)).toBeEnabled();
  await expect.soft(runAll(part)).toBeEnabled();
  await expect.soft(refresh(part)).toBeEnabled();
  expect.soft((await argsOf(page, "host_check_results"))[0]).toEqual({ folder: FOLDER });
});

test("AC25: Chạy kiểm tra asks for all, Dừng stops the row by its id, and Chạy lại asks for that one check", async ({ page }) => {
  const part = await openViec(page, world(mixed()));
  await runAll(part).click();
  await expect.poll(async () => (await argsOf(page, "host_check_run")).length).toBe(1);
  expect((await argsOf(page, "host_check_run"))[0]).toMatchObject({ folder: FOLDER });
  for (const name of ["typecheck", "test", "lint", "build"]) {
    await expect.soft(word(rowOf(part, name), "Chờ chạy"), name).toBeVisible();
    await expect.soft(stop(rowOf(part, name)), name).toBeEnabled();
  }
  await expect.soft(runAll(part)).toBeDisabled();
  await expect.soft(part).toContainText("Đang kiểm tra");

  const one = rowOf(part, "test");
  await stop(one).click();
  await expect(word(one, "Đã dừng")).toBeVisible();
  expect((await argsOf(page, "host_check_stop"))[0]).toMatchObject({ id: expect.stringMatching(/^ck-new-/) });
  await again(one).click();
  await expect(word(one, "Chờ chạy")).toBeVisible();
  const last = (await argsOf(page, "host_check_run")).at(-1);
  expect(last).toMatchObject({ folder: FOLDER, names: ["test"] });
});

test("AC25: the Task view shows the same part above the lần chạy, for the folder of the Task", async ({ page }) => {
  const part = await openTask(page, world(mixed()));
  const r = rowOf(part, "test");
  await expect(word(r, "Không đạt")).toBeVisible();
  await expect(part.getByRole("listitem")).toHaveCount(4);
  const runs = page.getByTestId("task-detail").getByText("Các lần chạy", { exact: true });
  expect((await part.boundingBox())!.y).toBeLessThan((await runs.boundingBox())!.y);
  await again(r).click();
  await expect.poll(async () => (await argsOf(page, "host_check_run")).length).toBe(1);
  expect((await argsOf(page, "host_check_run"))[0]).toMatchObject({ folder: FOLDER, names: ["test"] });
});

test("AC25, AC13: each ended state reads its word and what belongs under it, and can be run again", async ({ page }) => {
  const port = "Một trong các cổng đã khai (4173) đang có chương trình khác dùng. Đóng chương trình đó rồi chạy lại.";
  const program = "Không khởi động được pnpm. Xem nó đã được cài trên máy của host chưa.";
  const answer = results([
    ["typecheck", row("typecheck", "passed", { passedAfterFail: true })],
    ["test", row("test", "passed", { fenced: false })],
    ["e2e", row("e2e", "failed", { reason: "program", message: program, exitCode: undefined, startedAt: undefined, fenced: undefined })],
    ["serve", refused("serve", "port", port)],
    ["slow", row("slow", "timeout", { exitCode: undefined }, 500, 600)],
    ["halted", row("halted", "stopped", { exitCode: undefined }, 150, 20)],
    ["early", row("early", "stopped", { exitCode: undefined, startedAt: undefined, fenced: undefined }, 150, 20)],
    ["dead", row("dead", "lost", { exitCode: undefined }, 7300)],
  ]);
  const part = await openViec(page, world(answer));
  await expect(rowOf(part, "typecheck")).toBeVisible();
  for (const [name, state, lines] of [
    ["typecheck", "Đạt", ["đạt sau khi từng không đạt trên cùng nội dung"]],
    ["test", "Đạt", ["Không rào", UNFENCED]],
    ["e2e", "Không đạt", [program]],
    ["serve", "Không chạy", [port]],
    ["slow", "Quá giờ", ["dừng sau 10 phút", "8 phút trước"]],
    ["halted", "Đã dừng", ["chạy được 20 giây · 2 phút trước"]],
    ["early", "Đã dừng", ["2 phút trước"]],
    ["dead", "Mất liên lạc", ["2 giờ trước", "Host khởi động lại khi lệnh đang chạy. Không tự chạy lại."]],
  ] as const) {
    const r = rowOf(part, name);
    await expect.soft(word(r, state), name).toBeVisible();
    for (const line of lines) await expect.soft(r, name).toContainText(line);
    await expect.soft(again(r), name).toBeEnabled();
  }
  await expect.soft(word(rowOf(part, "typecheck"), "Không rào")).toHaveCount(0);
  await expect.soft(rowOf(part, "early")).not.toContainText("chạy được");
});

test("AC25: Không chạy shows the host's sentence for each reason, and a list approved again can be run although the row says approval", async ({ page }) => {
  const said = {
    approval: "Duyệt không còn hiệu lực. Duyệt lại trong Cài đặt.",
    fence: "Không dựng được hàng rào, nên lệnh không được chạy.",
    folder: "Thư mục này không còn là worktree của repo đã duyệt.",
    prepare: "Chuẩn bị không đạt (npm ci, mã thoát 1).",
    gone: "Danh sách kiểm tra đã đổi từ lúc bấm chạy. Chạy lại để dùng lệnh đang có.",
    unmeasured: "Git không nhận tệp x/git~1/f, nên không đo được nội dung thư mục.",
  };
  const answer = results(
    Object.entries(said).map(([reason, message]) => [reason, refused(reason, reason, message)]),
    { prepare: row("", "failed", {}, 5, 12) },
  );
  const part = await openViec(page, world(answer));
  await expect(rowOf(part, "approval")).toBeVisible();
  for (const [name, message] of Object.entries(said)) {
    const r = rowOf(part, name);
    await expect.soft(word(r, "Không chạy"), name).toBeVisible();
    await expect.soft(r, name).toContainText(message);
    await expect.soft(again(r), name).toBeEnabled();
  }
  const prepare = rowOf(part, PREPARE);
  await expect.soft(word(prepare, "Không đạt")).toBeVisible();
  await expect.soft(prepare).toContainText("mã thoát 1 · 12 giây · vừa xong");
  await expect.soft(runAll(part)).toBeEnabled();
});

test("AC25: a result that does not count reads Cũ with what it was and why, and names the file the agent changed", async ({ page }) => {
  const unmeasured = "Git không nhận tệp x/git~1/f, nên không đo được nội dung thư mục.";
  const answer = results(
    [
      ["content", row("content", "passed", { stale: "content" })],
      ["command", row("command", "failed", { stale: "command" }, 72100)],
      ["self", row("self", "passed", { stale: "self" }, 5)],
      ["during", row("during", "passed", { stale: "run" }, 310)],
      ["unmeasured", row("unmeasured", "passed", { stale: "unmeasured" })],
      ["flagged", row("flagged", "failed", { flagged: ["package.json"] })],
    ],
    // a passed preparing command is no row
    { unmeasured, prepare: row("", "passed") },
  );
  const part = await openViec(page, world(answer));
  await expect(rowOf(part, "content")).toBeVisible();
  for (const [name, was, why] of [
    ["content", "lần trước: Đạt · 3 phút trước", "Nội dung thư mục đã đổi sau lần kiểm tra này."],
    ["command", "lần trước: Không đạt · 20 giờ trước", "Lệnh trong danh sách đã đổi từ lần chạy đó."],
    ["self", "lần trước: Đạt · vừa xong", "Lệnh đã đổi file, hoặc không đo lại được nội dung."],
    ["during", "lần trước: Đạt · 5 phút trước", "Một lần chạy đã bắt đầu trong lúc kiểm tra chạy."],
    ["unmeasured", "lần trước: Đạt", unmeasured],
  ] as const) {
    const r = rowOf(part, name);
    await expect.soft(word(r, "Cũ"), name).toBeVisible();
    await expect.soft(word(r, "Đạt"), name).toHaveCount(0);
    await expect.soft(r, name).toContainText(was);
    await expect.soft(r, name).toContainText(why);
  }
  await expect.soft(rowOf(part, "flagged")).toContainText("Tác tử đã sửa package.json: nó quyết định kiểm tra chạy gì.");
  await expect.soft(rowOf(part, PREPARE)).toHaveCount(0);
});

test("AC25: a waiting row says what it waits for only as the host says it, a running one its limit, and each has Dừng", async ({ page }) => {
  const WHY = {
    run: "Chờ lần chạy trong thư mục kết thúc",
    check: "Chờ host rảnh: mỗi lúc một kiểm tra",
    port: "Chờ cổng đã khai được trả lại",
    place: "Chờ chỗ chạy",
  };
  const answer = results(
    [
      ["typecheck", row("typecheck", "running", {}, 0, 72)],
      ["run", row("run", "waiting", { waitsFor: "run" })],
      ["check", row("check", "waiting", { waitsFor: "check" })],
      ["port", row("port", "waiting", { waitsFor: "port" })],
      ["place", row("place", "waiting", { waitsFor: "place" })],
      ["silent", row("silent", "waiting")],
      ["later", row("later", "waiting", { waitsFor: "limit" }), false],
    ],
    { prepare: row("", "running", {}, 0, 20) },
  );
  const part = await openViec(page, world(answer));
  await expect(rowOf(part, "typecheck")).toBeVisible();
  await expect.soft(word(rowOf(part, "typecheck"), "Đang chạy")).toBeVisible();
  await expect.soft(rowOf(part, "typecheck")).toContainText("tối đa 10 phút");
  await expect.soft(word(rowOf(part, PREPARE), "Đang chạy")).toBeVisible();
  for (const name of ["run", "check", "port", "place", "silent", "later"]) {
    const r = rowOf(part, name);
    await expect.soft(word(r, "Chờ chạy"), name).toBeVisible();
    for (const [why, text] of Object.entries(WHY)) await expect.soft(r.getByText(text), `${name} / ${why}`).toHaveCount(why === name ? 1 : 0);
    await expect.soft(r, name).not.toContainText("limit");
  }
  for (const name of ["typecheck", "run", "check", "port", "place", "silent", "later", PREPARE]) {
    await expect.soft(stop(rowOf(part, name)), name).toBeEnabled();
    await expect.soft(anyRun(rowOf(part, name)), name).toHaveCount(0);
  }
  await expect.soft(runAll(part)).toBeDisabled();
  await sendsNothing(page, runAll(part));
  await expect.soft(part).toContainText("Đang kiểm tra");

  await stop(rowOf(part, PREPARE)).click();
  await expect.poll(async () => (await argsOf(page, "host_check_stop")).length).toBe(1);
  expect((await argsOf(page, "host_check_stop"))[0]).toMatchObject({ id: "ck-prepare" });
});

test("AC25: with every required check passed the part says so, whatever an optional one reads", async ({ page }) => {
  const answer = results([
    ["typecheck", row("typecheck", "passed", {}, 5)],
    ["test", row("test", "passed", { fenced: false }, 5)],
    ["build", row("build", "failed", {}, 5), false],
  ]);
  const part = await openViec(page, world(answer));
  await expect(word(rowOf(part, "build"), "Không đạt")).toBeVisible();
  await expect(part).toContainText("Bắt buộc đã đạt");
  await expect(part).not.toContainText("chưa đạt");
});

test("AC25: under a list to be approved again no result counts and nothing can be run, with a way to Cài đặt", async ({ page }) => {
  const answer = results([["test", row("test", "passed", { stale: "approval" }, 1200)]], {}, "void");
  const part = await openViec(page, world(answer));
  const r = rowOf(part, "test");
  await expect(word(r, "Cũ")).toBeVisible();
  await expect.soft(r).toContainText("lần trước: Đạt · 20 phút trước");
  await expect.soft(r).toContainText(NOT_COUNTED);
  await expect.soft(again(r)).toBeDisabled();
  await expect.soft(runAll(part)).toBeDisabled();
  await sendsNothing(page, again(r));
  await sendsNothing(page, runAll(part));
  await expect.soft(refresh(part)).toBeEnabled();
  await expect.soft(part).toContainText(VOID_CHANGED);
  await expect.soft(part).toContainText("1 bắt buộc chưa đạt");
  await put(page, { ...answer, list: { ...answer.list, void: "fence" } });
  await pushChecks(page, FOLDER);
  await expect.soft(part).toContainText(VOID_FENCE);
  await button(part, "Mở Cài đặt").click();
  await expect(page.getByRole("navigation", { name: "Mục cài đặt" })).toBeVisible();
});

test("11.4: a list approved before checks had network rules says so on the part too", async ({ page }) => {
  const answer = results([["test", row("test", "passed", { stale: "approval" })]], {}, "void");
  (answer.list as Record<string, unknown>).void = "network";
  const part = await openViec(page, world(answer));
  await expect(part).toContainText("Cần duyệt lại. Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại.");
  await expect(part).not.toContainText("đã đổi từ lúc duyệt");
});

test("AC25: a folder that was removed keeps its last results as Cũ, and nothing can be run", async ({ page }) => {
  const answer = results([["test", row("test", "passed", { stale: "unmeasured" })]], { folderGone: true, unmeasured: "Thư mục không còn." });
  const part = await openViec(page, world(answer));
  const r = rowOf(part, "test");
  await expect(word(r, "Cũ")).toBeVisible();
  await expect.soft(r).toContainText("lần trước: Đạt");
  await expect.soft(part).toContainText(GONE);
  await expect.soft(again(r)).toBeDisabled();
  await expect.soft(runAll(part)).toBeDisabled();
  await sendsNothing(page, again(r));
  await sendsNothing(page, runAll(part));
});

test("AC25: a host without checks.run shows the sentence of an older host and offers no run", async ({ page }) => {
  const part = await openViec(page, world(null));
  await expect(part).toContainText(OLD_HOST);
  await expect(part.getByRole("button", { name: /^Chạy/, disabled: false })).toHaveCount(0);
  await expect(part.getByRole("listitem")).toHaveCount(0);
  expect(await callsTo(page, "host_check_run")).toHaveLength(0);
});

test("AC25: a host that does not say the flag draws no part, and is asked nothing", async ({ page }) => {
  await openViec(page, world(null, { checkLists: { local: { canFence: true, lists: [] } } }));
  const detail = page.getByTestId("viec-detail");
  await expect(detail.getByRole("region", { name: "Lần chạy", exact: true })).toBeVisible();
  // the host has answered and the page has had time to act on it
  await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(0);
  await page.clock.runFor(2000);
  await expect(partIn(detail)).toHaveCount(0);
  await expect(detail.getByTestId("checks-part")).toHaveCount(0);
  const asked = await page.evaluate(() => (window as any).__fake.calls.map((c: any) => c.cmd as string) as string[]);
  expect(asked.filter((c) => c === "task_get" || /^host_check_(results|run|stop)$/.test(c))).toEqual([]);
});

test("AC25: a read that fails says why and Thử lại reads again; a press the host refuses says why", async ({ page }) => {
  const why = "host không trả lời kịp";
  const no = "thư mục này không còn là worktree của repo đã duyệt";
  const fail = (cmd: string, message: string) => ({ local: { [cmd]: { error: { code: "internal", message } } } });
  const part = await openViec(page, world(mixed(), { hostFault: fail("host_check_results", why) }));
  await expect(part).toContainText(`Không đọc được kết quả kiểm tra: ${why}`);
  await page.evaluate((f) => void ((window as any).__fake.state.hostFault = f), fail("host_check_run", no));
  await button(part, "Thử lại").click();
  await expect(rowOf(part, "test")).toBeVisible();
  await again(rowOf(part, "test")).click();
  await expect(part).toContainText(`Không xếp được kiểm tra: ${no}`);
  await expect(word(rowOf(part, "test"), "Không đạt")).toBeVisible();
});

test("AC25: a folder outside a git repo says it cannot have checks", async ({ page }) => {
  const part = await openViec(page, world({ repo: null, list: null, checks: [], prepare: null }));
  await expect(part).toContainText("Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra.");
  await expect(anyRun(part)).toHaveCount(0);
});

test("AC25: a Việc with no Lượt giao says there is no folder to check, and asks the host nothing", async ({ page }) => {
  const w = world(mixed());
  w.viec.details["wi-a"].tasks = [];
  Object.assign(w.viec.cards[0], { newest: null, linked: 0 });
  const part = await openViec(page, w);
  await expect(part).toContainText("Việc này chưa có Lượt giao nên chưa có thư mục để kiểm tra. “Xong” không bị chặn.");
  await expect(anyRun(part)).toHaveCount(0);
  expect(await reads(page)).toBe(0);
});

test("AC25: a Task of a remote host asks that host to read, run and stop, and reads again on that host's push", async ({ page }) => {
  const remote = {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    hostTasks: [],
    remote: { h1: { workflows: [], runs: [], gates: [], tasks: [task] } },
    executions: { "h1/tk-1": [exec] },
    checkLists: { local: { results: {} }, h1: { canFence: true, lists: [], results: { [FOLDER]: mixed() } } },
  };
  await boot(page, remote);
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByRole("combobox", { name: "Host" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-1").click();
  const part = partIn(page.getByTestId("task-detail"));
  const r = rowOf(part, "test");
  await expect(word(r, "Không đạt")).toBeVisible();
  await page.clock.runFor(2000);

  await again(r).click();
  await expect(word(r, "Chờ chạy")).toBeVisible();
  await stop(r).click();
  await expect(word(r, "Đã dừng")).toBeVisible();
  for (const cmd of ["host_check_results", "host_check_run", "host_check_stop"]) {
    const sent = (await callsTo(page, cmd)).map((c) => (c.args as any).hostId);
    expect.soft(sent.length, cmd).toBeGreaterThan(0);
    expect
      .soft(
        sent.filter((h) => h !== "h1"),
        cmd,
      )
      .toEqual([]);
  }

  await page.clock.runFor(2000);
  const base = await reads(page);
  await pushChecks(page, FOLDER, "h1");
  await readsAre(page, base + 1);
});

// ---- AC26

const HOSTILE =
  '\u001b[31m<img src=x onerror="window.__pwned=1">\u001b[0m\nxem https://example.invalid/bao-cao\n[bao cao](https://example.invalid/md)\nđang tải\rxong';
const SHOWN = [
  '⟨U+001B⟩[31m<img src=x onerror="window.__pwned=1">⟨U+001B⟩[0m',
  "xem https://example.invalid/bao-cao",
  "[bao cao](https://example.invalid/md)",
  "đang tải⟨U+000D⟩xong",
];

/** Nothing under `scope` became markup or a link, and no raw control character is left. */
async function plain(page: Page, scope: Locator, controls = true) {
  await expect(scope.locator("img, a, [role=link]")).toHaveCount(0);
  if (controls) {
    const text = await scope.evaluate((e) => e.textContent ?? "");
    expect.soft(text).not.toContain("\u001b");
    expect.soft(text).not.toContain("\r");
  }
  expect.soft(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
}

test("AC26: a result opens to the command, exit code, duration and the output as plain text", async ({ page }) => {
  const answer = results([
    ["test", row("test", "failed", { command: "npm run test -- a\u202eb", output: HOSTILE, outputBytes: 217088, outputHash: "h" }, 200, 42)],
  ]);
  const part = await openViec(page, world(answer));
  const r = rowOf(part, "test");
  await expect(r).toBeVisible();
  await expect(output(r)).toBeHidden();
  await fold(r).click();
  const box = output(r);
  await expect(box).toBeVisible();
  for (const line of SHOWN) await expect.soft(box).toContainText(line);
  await expect.soft(r).toContainText("npm run test -- a⟨U+202E⟩b");
  await expect.soft(r).toContainText(/Mã thoát\s*1/);
  await expect.soft(r).toContainText(/Thời gian\s*42 giây/);
  await expect.soft(r).toContainText(/Thư mục\s*\S*t1/);
  await expect.soft(r).toContainText("212 KiB");
  await expect.soft(r).toContainText("đã lọc khóa bí mật");
  await expect.soft(r).not.toContainText(WHOLE);
  await plain(page, r);
  await box.getByText("https://example.invalid/bao-cao").first().click();
  expect(
    (await page.evaluate(() => (window as any).__fake.calls.map((c: any) => c.cmd as string) as string[])).filter(
      (c) => c.includes("opener") || c === "open_url",
    ),
  ).toEqual([]);
});

test("AC26: a short output says it is whole, and a command that printed nothing has neither line nor box", async ({ page }) => {
  const answer = results([
    ["short", row("short", "passed", { output: "ok\n", outputBytes: 3 })],
    ["mute", row("mute", "passed", { outputBytes: 0 })],
  ]);
  const part = await openViec(page, world(answer));
  const short = rowOf(part, "short");
  await fold(short).click();
  await expect(output(short)).toBeVisible();
  await expect.soft(short).toContainText(WHOLE);
  const mute = rowOf(part, "mute");
  await fold(mute).click();
  await expect(mute).toContainText(/Mã thoát\s*0/);
  await expect.soft(output(mute)).toHaveCount(0);
  await expect.soft(mute).not.toContainText("đã lọc khóa bí mật");
});

test("AC26: the host's sentence is plain text too, and output that could not be filtered is said to be not kept", async ({ page }) => {
  const answer = results([
    ["test", refused("test", "unmeasured", `Git: ${HOSTILE}`)],
    ["lint", row("lint", "failed", { exitCode: 2, outputKept: false }, 5, 9)],
  ]);
  const part = await openViec(page, world(answer));
  const r = rowOf(part, "test");
  await expect(r).toContainText('<img src=x onerror="window.__pwned=1">');
  await expect.soft(r).toContainText("https://example.invalid/bao-cao");
  await plain(page, r, false);
  const lint = rowOf(part, "lint");
  await fold(lint).click();
  await expect(lint).toContainText("Không giữ đầu ra: không lọc được khóa bí mật trong đó.");
  await expect(output(lint)).toHaveCount(0);
});

// ---- AC27

/** Reads have come to `n` and stay there while the app's clock goes on. */
async function readsAre(page: Page, n: number) {
  await expect.poll(() => reads(page)).toBe(n);
  await page.clock.runFor(2000);
  expect(await reads(page)).toBe(n);
}
const ended = (page: Page) => emit(page, "task-event", { hostId: "local", kind: "execution.exited", task, execution: exec });

test("AC27: the Việc page reads when it opens, on a push of its folder, on a lần chạy ended and on Làm mới, and not as time passes", async ({ page }) => {
  const part = await openViec(page, world(mixed()));
  await expect(rowOf(part, "test")).toBeVisible();
  await page.clock.runFor(2000);
  const base = await reads(page);
  expect(base).toBeGreaterThan(0);
  expect(base).toBeLessThanOrEqual(2);

  const before = await allCalls(page);
  await page.clock.runFor(5 * 60_000);
  // the app's own polls did run in that time, so "no read" means something
  expect(await allCalls(page)).toBeGreaterThan(before);
  await readsAre(page, base);

  await refresh(part).click();
  await readsAre(page, base + 1);

  await put(page, results([["test", row("test", "passed", {}, 5)]]));
  await pushChecks(page, FOLDER);
  await readsAre(page, base + 2);
  await expect(word(rowOf(part, "test"), "Đạt")).toBeVisible();

  await pushChecks(page, "/w/app/other");
  await pushChecks(page, FOLDER, "h1");
  await readsAre(page, base + 2);

  await put(page, results([["test", row("test", "passed", { stale: "content" }, 5)]]));
  await ended(page);
  await readsAre(page, base + 3);
  await expect(word(rowOf(part, "test"), "Cũ")).toBeVisible();
});

test("AC27: the Task view reads on its push and on the end of its lần chạy, and not as time passes", async ({ page }) => {
  const part = await openTask(page, world(mixed()));
  await expect(rowOf(part, "test")).toBeVisible();
  await page.clock.runFor(2000);
  const base = await reads(page);
  expect(base).toBeGreaterThan(0);
  await page.clock.runFor(5 * 60_000);
  await readsAre(page, base);
  await pushChecks(page, FOLDER);
  await readsAre(page, base + 1);
  await ended(page);
  await readsAre(page, base + 2);
});

// ---- AC28

test("AC28: a repo with no approved check says so, offers no run, and leads to Cài đặt", async ({ page }) => {
  const part = await openViec(page, world({ repo: REPO, list: null, checks: [], prepare: null }));
  await expect(part).toContainText(NO_CHECKS);
  await expect(anyRun(part)).toHaveCount(0);
  await expect(part.getByRole("listitem")).toHaveCount(0);
  await button(part, "Mở Cài đặt").click();
  await expect(page.getByRole("navigation", { name: "Mục cài đặt" })).toBeVisible();
});

// ---- AC29

/** Presses `key` until `target` holds the focus: Shift+Tab goes back, so a walk never goes round the whole app. */
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  await expect(target).toBeVisible();
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    // WebKit's plain Tab passes over every button (Safari's default)
    await page.keyboard.press(page.context().browser()?.browserType().name() === "webkit" ? `Alt+${key}` : key);
  }
  await expect(target).toBeFocused();
}

test("AC29: run all, refresh, stop, run again and the output all work by keyboard alone", async ({ page }) => {
  const answer = results([["test", row("test", "failed", { output: "1 failed\n".repeat(40), outputBytes: 360 }, 200, 42)]]);
  const part = await openViec(page, world(answer));
  const r = rowOf(part, "test");
  await expect(r).toBeVisible();

  await tabTo(page, fold(r));
  await page.keyboard.press("Enter");
  await expect(output(r)).toBeVisible();
  await tabTo(page, output(r));

  await tabTo(page, refresh(part), "Shift+Tab");
  const before = await reads(page);
  await page.keyboard.press("Enter");
  await expect.poll(() => reads(page)).toBeGreaterThan(before);

  await tabTo(page, runAll(part), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(word(r, "Chờ chạy")).toBeVisible();

  await tabTo(page, stop(r));
  await page.keyboard.press("Space");
  await expect(word(r, "Đã dừng")).toBeVisible();

  await tabTo(page, again(r));
  await page.keyboard.press("Enter");
  await expect(word(r, "Chờ chạy")).toBeVisible();
  expect((await argsOf(page, "host_check_run")).at(-1)).toMatchObject({ names: ["test"] });
});

test("AC29: the focus stays on the button through Chạy lại, Dừng and a Chạy kiểm tra that goes off", async ({ page }) => {
  const part = await openViec(page, world(results([["test", row("test", "failed")]])));
  const r = rowOf(part, "test");
  await tabTo(page, again(r));
  await page.keyboard.press("Enter");
  await expect(stop(r)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(again(r)).toBeFocused();
  await tabTo(page, runAll(part), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(runAll(part)).toBeDisabled();
  await expect(runAll(part)).toBeFocused();
});

test("AC29: when the row that holds the focus goes away, the focus goes to Làm mới", async ({ page }) => {
  const going = results([["test", row("test", "waiting")]], { prepare: row("", "running", {}, 0, 20) });
  const part = await openViec(page, world(going));
  await tabTo(page, stop(rowOf(part, PREPARE)));
  await put(page, results([["test", row("test", "passed", {}, 5)]], { prepare: row("", "passed", {}, 5) }));
  await pushChecks(page, FOLDER);
  await expect(rowOf(part, PREPARE)).toHaveCount(0);
  await expect(refresh(part)).toBeFocused();
});

test("AC29: the way to Cài đặt works by keyboard", async ({ page }) => {
  const part = await openViec(page, world({ repo: REPO, list: null, checks: [], prepare: null }));
  await tabTo(page, button(part, "Mở Cài đặt"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("navigation", { name: "Mục cài đặt" })).toBeVisible();
});

/** A letter only Vietnamese writes; "Xong" is a name the English keeps. */
const VIETNAMESE = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i;
async function english(part: Locator, lines: string[]) {
  for (const line of lines) await expect.soft(part).toContainText(line);
  const text = (await part.innerText()).replace(/Xong/g, "");
  expect.soft(text.split("\n").filter((l) => VIETNAMESE.test(l))).toEqual([]);
}

test("AC29: in English, the ended rows and the header are English", async ({ page }) => {
  const answer = results(
    [
      ["typecheck", row("typecheck", "passed", { passedAfterFail: true, fenced: false })],
      ["test", row("test", "failed", { output: "x", outputBytes: 217088, flagged: ["package.json"] }, 200, 42)],
      ["lint", row("lint", "passed", { stale: "content" })],
      ["command", row("command", "passed", { stale: "command" })],
      ["self", row("self", "passed", { stale: "self" })],
      ["during", row("during", "passed", { stale: "run" })],
      ["slow", row("slow", "timeout", { exitCode: undefined }, 500, 600)],
      ["halted", row("halted", "stopped", { exitCode: undefined })],
      ["dead", row("dead", "lost", { exitCode: undefined }, 7300)],
      ["serve", refused("serve", "port", "Port 4173 is taken.")],
      ["kept", row("kept", "failed", { outputKept: false })],
      ["short", row("short", "passed", { output: "ok", outputBytes: 2 })],
      ["build", null, false],
    ],
    { prepare: row("", "failed", {}, 5, 12) },
  );
  const part = await openViec(page, world(answer), "en");
  await expect(rowOf(part, "typecheck")).toBeVisible();
  for (const name of ["test", "kept", "short"]) await rowOf(part, name).locator("summary, button").filter({ hasText: "Command and output" }).click();
  await expect.soft(button(part, "Run checks")).toBeVisible();
  await expect.soft(button(part, "Refresh")).toBeVisible();
  await expect.soft(button(rowOf(part, "test"), /^Run again/)).toBeVisible();
  await expect.soft(button(rowOf(part, "build"), /^Run(?! again| checks)/)).toBeVisible();
  await expect.soft(rowOf(part, "test").getByLabel("Outputs", { exact: true })).toBeVisible();
  await english(part, [
    "required checks not passed",
    "Newest agent task, folder t1",
    "Pass",
    "Fail",
    "Out of date",
    "Not started",
    "Timed out",
    "stopped after 10 minutes",
    "Stopped",
    "Lost",
    "Did not run",
    "Unfenced",
    "optional",
    "Setup command",
    "3 min ago",
    "2 h ago",
    "just now",
    "18 s",
    "exit code 1",
    "last time: Pass",
    "passed after failing on the same content",
    "The command ran with your full rights on that machine.",
    "The folder content changed after this check.",
    "The command in the list changed since that run.",
    "The command changed files, or the content could not be measured again.",
    "A run started while the check ran.",
    "The host restarted while the command ran. It does not run again by itself.",
    "An agent edited package.json: it decides what the check runs.",
    "Exit code",
    "Duration",
    "of output, secrets filtered out. Opens at the last line.",
    "The whole output, secrets filtered out.",
    "ran for 18 s",
    "Output not kept: its secrets could not be filtered out.",
  ]);
});

test("AC29: in English, waiting and running rows are English", async ({ page }) => {
  const answer = results([
    ["typecheck", row("typecheck", "running", {}, 0, 72)],
    ["run", row("run", "waiting", { waitsFor: "run" })],
    ["check", row("check", "waiting", { waitsFor: "check" })],
    ["port", row("port", "waiting", { waitsFor: "port" })],
    ["place", row("place", "waiting", { waitsFor: "place" })],
  ]);
  const part = await openViec(page, world(answer), "en");
  await expect(rowOf(part, "typecheck")).toBeVisible();
  await expect.soft(button(rowOf(part, "typecheck"), /^Stop/)).toBeVisible();
  await english(part, [
    "Checking",
    "Running",
    "Queued",
    "up to 10 minutes",
    "Waiting for the run in this folder to end",
    "Waiting for the host: one check at a time",
    "Waiting for the declared port to be given back",
    "Waiting for a place",
  ]);
});

for (const [state, answer, lines] of [
  ["a repo with no check", { repo: REPO, list: null, checks: [], prepare: null }, ["This repo has no check command yet.", "Open Settings"]],
  ["an older host", null, ["This host cannot run checks yet. Stop its terminals, then open ikeTerm again to use the new host."]],
  [
    "a list to approve again",
    results([["test", row("test", "passed", { stale: "approval" })]], {}, "void"),
    [
      "Needs approval again. The list or the repo folder changed since the approval. Read it again, then approve it again.",
      "The list has to be approved again, so this result no longer counts.",
      "1 required check not passed",
    ],
  ],
  [
    "a removed folder",
    results([["test", row("test", "passed", { stale: "unmeasured" })]], { folderGone: true, unmeasured: "The folder is gone." }),
    ["The folder was removed. These are the last results."],
  ],
] as const) {
  test(`AC29: in English, ${state} reads in English`, async ({ page }) => {
    const part = await openViec(page, world(answer), "en");
    await expect(part).toContainText(lines[0]);
    await english(part, [...lines]);
  });
}

// ---- no way to the network (10.7)

const NO_NET = "Host không mở được đường ra mạng cho lệnh này. Trên Linux, cài socat bằng trình quản lý gói của hệ thống rồi chạy lại.";
const cutOff = () =>
  results(
    [
      ["test", row("test", "passed", { noNetwork: true })],
      ["lint", row("lint", "passed")],
    ],
    { prepare: row("", "failed", { noNetwork: true }) },
  );

test("10.7: a command that ran with no way to the network says so on its row, and its state stays", async ({ page }) => {
  const part = await openViec(page, world(cutOff()));
  for (const [name, state] of [
    ["test", "Đạt"],
    [PREPARE, "Không đạt"],
  ]) {
    const r = rowOf(part, name);
    await expect(word(r, state)).toBeVisible();
    await expect(word(r, "Không có mạng")).toBeVisible();
    await expect(r).toContainText(NO_NET);
  }
  await expect(word(rowOf(part, "lint"), "Không có mạng")).toHaveCount(0);
  await expect(rowOf(part, "lint")).not.toContainText(NO_NET);
});

test("10.7: no way to the network reads in English", async ({ page }) => {
  const part = await openViec(page, world(cutOff()), "en");
  await expect(word(rowOf(part, "test"), "No network")).toBeVisible();
  await expect(rowOf(part, "test")).toContainText("On Linux, install socat with the system's package manager, then run it again.");
});

// V4-6 (AC45, AC46): "Xong" that the host refuses over a required check, and "Đóng dù chưa đạt".

const UNMET = [
  { name: "test", state: "failed" },
  { name: "lint", state: "never" },
];
const unmetViec = (unmet: unknown[]) => ({ ...viec(), unmet: { "wi-a": unmet } });
const pressDone = async (page: Page) => {
  await page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true }).click();
  await page.getByRole("menuitem", { name: "Xong", exact: true }).click();
};
const question = (page: Page) => page.getByTestId("close-unmet-dialog");
const CHANGED = "Kiểm tra chưa đạt đã đổi từ lúc hỏi. Xem lại trước khi đóng.";
/** Keeps the answer of `cmd` back until `__release()`. */
const hold = (page: Page, cmd: string) =>
  page.evaluate((name) => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === name ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
  }, cmd);
const closes = async (page: Page) => (await argsOf(page, "host_item_close")).map((a: any) => a.unmet);

test("a refused Xong asks with the host's names and states; Hủy has the focus, and only Đóng dù chưa đạt closes", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  const ask = question(page);
  await expect(ask).toContainText("Đóng VIEC-A dù chưa đạt?");
  await expect(ask.getByRole("listitem")).toHaveText(["Không đạttest", "Chưa chạylint"]);
  await expect(ask.getByRole("listitem").locator("svg")).toHaveCount(2);
  await expect(ask.getByRole("button", { name: "Đóng dù chưa đạt" })).toHaveAttribute("data-variant", "destructive");
  await expect(ask).not.toContainText(CHANGED);
  await expect(page.getByText("Chưa đóng được")).toHaveCount(0);
  await expect(ask.getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  // the menu button, or the card when the answer was faster than the closing menu (close-unmet.spec.ts)
  await expect(page.locator('[data-testid="viec-card"]:focus, [aria-label="Thao tác của VIEC-A"]:focus')).toHaveCount(1);
  expect(await closes(page)).toEqual([undefined]);

  await pressDone(page);
  await question(page).getByRole("button", { name: "Đóng dù chưa đạt" }).click();
  await expect(question(page)).toHaveCount(0);
  expect((await closes(page)).at(-1)).toEqual(UNMET);
  expect(await callsTo(page, "host_check_run")).toHaveLength(0);
});

test("a check that changed while the question stood is asked about again; a list that cannot be read has its own name", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  await expect(question(page)).toContainText("lint");
  await page.evaluate(() => ((window as any).__fake.state.viec.unmet["wi-a"] = [{ name: "", state: "stale" }]));
  await question(page).getByRole("button", { name: "Đóng dù chưa đạt" }).click();
  await expect(question(page).getByRole("listitem")).toHaveText(["Cũdanh sách kiểm tra"]);
  // a new question: "Hủy" has the focus again, so a held Enter closes nothing over names not read
  await page.waitForTimeout(100);
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await expect(question(page)).toContainText(CHANGED);
  await question(page).getByRole("button", { name: "Đóng dù chưa đạt" }).click();
  await expect(question(page)).toHaveCount(0);
  expect((await closes(page)).at(-1)).toEqual([{ name: "", state: "stale" }]);
});

test("a Việc changed while the question stood is not closed by it", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  await expect(question(page)).toBeVisible();
  // edited elsewhere, and the board has read it
  await page.evaluate(() => {
    const item = (window as any).__fake.state.viec.cards[0].item;
    item.title = "Title edited elsewhere";
    item.status = "todo";
    item.rev += 1;
  });
  await page.clock.runFor(10_500);
  await expect(page.getByTestId("viec-card")).toContainText("Title edited elsewhere");
  await question(page).getByRole("button", { name: "Đóng dù chưa đạt" }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByTestId("viec-refusal")).toContainText("Việc đã đổi; hãy xem lại");
  expect((await argsOf(page, "host_item_close")).map((a: any) => [a.shownStatus, a.shownRev])).toEqual([
    ["doing", 1],
    ["doing", 1],
  ]);
});

test("a refusal with nothing to name shows the host's sentence and no question", async ({ page }) => {
  const message = "Chưa đóng được VIEC-A.\u202e";
  await boot(page, world(mixed(), { viec: { ...viec(), fail: { host_item_close: { code: "gate_required", message } } } }));
  await pressDone(page);
  await expect(page.getByTestId("viec-refusal")).toContainText("Chưa đóng được VIEC-A.⟨U+202E⟩");
  await expect(question(page)).toHaveCount(0);
});

const NO_FENCE = "Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn.";

test("Chạy kiểm tra is offered for a folder with a required check, runs only the required ones, and opens the Việc", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  const run = question(page).getByRole("button", { name: "Chạy kiểm tra" });
  await expect(run).toBeVisible();
  // a host that fences: nothing is added
  await expect(question(page)).not.toContainText(NO_FENCE);
  await expect(run).not.toHaveAttribute("aria-describedby");
  await run.click();
  await expect(page.getByTestId("viec-detail")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  // "build" is on the list and not required
  expect(await argsOf(page, "host_check_run")).toEqual([{ folder: FOLDER, names: ["typecheck", "test", "lint"], item: "wi-a" }]);
  expect(await closes(page)).toEqual([undefined]);
});

test("a host with no fence is said so beside Chạy kiểm tra, before the press", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET), checkLists: { local: { canFence: false, lists: [], results: { [FOLDER]: mixed() } } } }));
  await pressDone(page);
  const run = question(page).getByRole("button", { name: "Chạy kiểm tra" });
  await expect(question(page).getByRole("alert")).toHaveText(NO_FENCE);
  await expect(run).toHaveAccessibleDescription(NO_FENCE);
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  expect(await callsTo(page, "host_check_run")).toHaveLength(0);
});

// without the host's word on the fence the warning cannot be given, so the press is not offered
test("Chạy kiểm tra is not offered while the host does not say whether it fences, and comes once a later read says", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await refuseCalls(page, "host_check_list", "args", "no answer");
  await pressDone(page);
  await expect.poll(() => reads(page)).toBeGreaterThan(0);
  // the refusal is not in the mock's call list; give the button the time it would take to come
  await page.waitForTimeout(500);
  await expect(question(page).getByRole("button", { name: "Chạy kiểm tra" })).toHaveCount(0);
  await refuseCalls(page, "host_check_list", "args", null);
  await pushChecks(page, FOLDER);
  await expect(question(page).getByRole("button", { name: "Chạy kiểm tra" })).toBeVisible();
});

for (const [what, answer] of [
  ["the folder is gone", results([["test", row("test", "failed")]], { folderGone: true })],
  ["no check is required", results([["test", row("test", "failed"), false]])],
] as const)
  test(`Chạy kiểm tra is not offered when ${what}`, async ({ page }) => {
    await boot(page, world(answer, { viec: unmetViec(UNMET) }));
    await pressDone(page);
    await expect(question(page)).toBeVisible();
    await expect.poll(() => reads(page)).toBeGreaterThan(0);
    await expect(question(page).getByRole("button", { name: "Chạy kiểm tra" })).toHaveCount(0);
  });

test("Chạy kiểm tra that the host refuses says why and leaves the question; it is off while a check goes", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await refuseCalls(page, "host_check_run", "args", "no room");
  await pressDone(page);
  const run = question(page).getByRole("button", { name: "Chạy kiểm tra" });
  await run.click();
  await expect(question(page).getByRole("alert")).toContainText("Không xếp được kiểm tra: no room");
  await expect(question(page)).toBeVisible();
  await refuseCalls(page, "host_check_run", "args", null);
  await run.click();
  await expect(page.getByTestId("viec-detail")).toBeVisible();
});

test("Chạy kiểm tra is off while a check waits", async ({ page }) => {
  await boot(page, world(results([["test", row("test", "waiting")]]), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  await expect(question(page).getByRole("button", { name: "Chạy kiểm tra" })).toBeDisabled();
});

test("Xong shows as busy while the host measures, and is off on every card", async ({ page }) => {
  const two = viec();
  const first = two.cards[0];
  two.cards.push({ ...first, item: { ...first.item, id: "wi-b", key: "VIEC-B", title: "Title b" } });
  await boot(page, world(mixed(), { viec: two }));
  await hold(page, "host_item_close");
  await pressDone(page);
  const card = page.locator('[data-testid="viec-card"][data-id="wi-a"]');
  await expect(card.getByRole("status")).toHaveText("Đang đóng…");
  for (const key of ["VIEC-A", "VIEC-B"]) {
    await page.getByRole("button", { name: `Thao tác của ${key}`, exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Xong", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
  }
  await page.evaluate(() => (window as any).__release());
  await expect(card.getByText("Đang đóng…")).toHaveCount(0);
});

test("the question waits while another dialog is open, and never takes its place", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await hold(page, "host_item_close");
  await pressDone(page);
  await page.getByRole("button", { name: "Việc mới…" }).click();
  const form = page.getByTestId("viec-form");
  await form.getByLabel("Tiêu đề").fill("Typed while it waits");
  // no field focused: the dialog itself is what the question waits for
  await form.getByRole("button", { name: "Hủy", exact: true }).focus();
  await page.evaluate(() => (window as any).__release());
  await expect.poll(async () => (await callsTo(page, "host_check_unmet")).length).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await expect(form.getByLabel("Tiêu đề")).toHaveValue("Typed while it waits");
  await form.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
});

test("the question waits while Settings is open over the board", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await hold(page, "host_item_close");
  await pressDone(page);
  await page.getByRole("button", { name: "Cài đặt" }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await expect(settings).toBeVisible();
  await page.evaluate(() => (window as any).__release());
  await expect.poll(async () => (await callsTo(page, "host_check_unmet")).length).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await settings.getByRole("button", { name: "Quay lại" }).click();
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
});

test("Hủy while the checks are being asked: their answer opens nothing", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  await expect(question(page)).toBeVisible();
  await hold(page, "host_check_run");
  await question(page).getByRole("button", { name: "Chạy kiểm tra" }).click();
  await question(page).getByRole("button", { name: "Hủy" }).click();
  await expect(question(page)).toHaveCount(0);
  await page.evaluate(() => (window as any).__release());
  await page.waitForTimeout(200);
  await expect(page.getByTestId("viec-detail")).toHaveCount(0);
});

test("a hidden character in the name of an unmet check is seen", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec([{ name: "te\u200dst", state: "failed" }]) }));
  await pressDone(page);
  await expect(question(page).getByRole("listitem")).toHaveText(["Không đạtte⟨U+200D⟩st"]);
});

// AC54: a Linux host that runs no check is not told to restart

const LINUX = "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.";
for (const [os, said] of [
  ["linux", LINUX],
  ["macos", OLD_HOST],
] as const)
  test(`AC54: the Việc of a ${os} host that runs no check`, async ({ page }) => {
    const part = await openViec(page, world(null, { checkLists: { local: { canFence: true, os, lists: [], results: null } } }));
    await expect(part).toContainText(said);
    await expect(part.getByRole("button", { name: /^Chạy/, disabled: false })).toHaveCount(0);
    await expect(part.getByRole("listitem")).toHaveCount(0);
    expect(await reads(page)).toBe(0);
  });

test("AC54: a remote Linux host is told by its refusal, whatever this machine is", async ({ page }) => {
  await boot(page, {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    hostTasks: [],
    remote: { h1: { workflows: [], runs: [], gates: [], tasks: [task] } },
    executions: { "h1/tk-1": [exec] },
    checkLists: { local: { os: "macos", results: {} }, h1: { canFence: true, lists: [], results: {} } },
  });
  await refuseCalls(page, "host_check_results", "args", { code: "host_too_old", message: LINUX } as any);
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByRole("combobox", { name: "Host" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-1").click();
  const part = partIn(page.getByTestId("task-detail"));
  await expect(part).toContainText(LINUX);
  await expect(part).not.toContainText(OLD_HOST);
});

// IKE-470: a list approved while the host fenced still reads approved when the fence is gone
for (const [what, canFence, fault, said, list] of [
  ["cannot fence", false, undefined, true, "approved"],
  ["fences", true, undefined, false, "approved"],
  ["cannot say whether it fences", false, { local: { host_check_list: { error: "internal" } } }, false, "approved"],
  ["cannot fence and whose list must be approved again", false, undefined, false, "void"],
] as const)
  test(`IKE-470: a host that ${what}: what Chạy and Chạy kiểm tra say before the press`, async ({ page }) => {
    const answer = { ...mixed(), list: { ...mixed().list, state: list, ...(list === "void" ? { void: "changed" } : {}) } };
    const checkLists = { local: { canFence, lists: [], results: { [FOLDER]: answer } } };
    const part = await openViec(page, world(answer, { checkLists, hostFault: fault }));
    await expect.poll(async () => (await callsTo(page, "host_check_list")).length).toBeGreaterThan(0);
    await expect(part.getByRole("alert").filter({ hasText: NO_FENCE })).toHaveCount(said ? 1 : 0);
    for (const run of [runAll(part), first(rowOf(part, "build")), again(rowOf(part, "test"))]) {
      await expect(run).toBeVisible();
      if (said) await expect(run).toHaveAccessibleDescription(NO_FENCE);
      else await expect(run).not.toHaveAttribute("aria-describedby");
    }
  });

const SLOW = { local: { host_check_list: { delayMs: 3000 } } };
const asked = (page: Page) => expect.poll(async () => (await callsTo(page, "host_check_list")).length).toBeGreaterThan(0);

test("IKE-470: a host that never answers about the fence holds nothing back", async ({ page }) => {
  const answer = results([
    ["test", row("test", "running")],
    ["build", null, false],
  ]);
  const part = await openViec(page, world(answer, { hostFault: { local: { host_check_list: { never: true } } } }));
  await asked(page);
  await expect(part.getByRole("listitem")).toHaveCount(2);
  await expect(part.getByText("Đang kiểm tra", { exact: true })).toBeVisible();
  for (const b of [runAll(part), first(rowOf(part, "build")), stop(rowOf(part, "test"))]) {
    await expect(b).toBeVisible();
    await expect(b).not.toHaveAttribute("aria-describedby");
  }
  await expect(part).not.toContainText(NO_FENCE);
});

test("IKE-470: reads faster than the answer do not hide it, a new read keeps the last one, and the focus asks again", async ({ page }) => {
  const list = (canFence: boolean) => ({ local: { canFence, lists: [], results: { [FOLDER]: mixed() } } });
  const part = await openViec(page, world(mixed(), { checkLists: list(false), hostFault: SLOW }));
  await asked(page);
  const warned = part.getByRole("alert").filter({ hasText: NO_FENCE });
  // every 2 s against an answer that takes 3 s
  for (let i = 0; i < 3; i++) {
    await refresh(part).click();
    await page.clock.runFor(2000);
  }
  // at once: the newest question is still out, and the clock of the page runs on by itself
  await expect(warned).toHaveCount(1, { timeout: 500 });
  await setFake(page, { checkLists: list(true) } as unknown as Fake);
  await refresh(part).click();
  await expect(warned).toHaveCount(1);
  await page.clock.runFor(4000);
  await expect(warned).toHaveCount(0);
  await expect(runAll(part)).not.toHaveAttribute("aria-describedby");
  await setFake(page, { checkLists: list(false) } as unknown as Fake);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.runFor(4000);
  await expect(warned).toHaveCount(1);
});

test("IKE-470: the sandbox switched off in Settings is asked about again on the way back", async ({ page }) => {
  const list = (canFence: boolean) => ({ local: { canFence, lists: [], results: { [FOLDER]: mixed() } } });
  const part = await openTask(page, world(mixed(), { checkLists: list(true) }));
  await asked(page);
  await expect(runAll(part)).toBeVisible();
  await expect(part).not.toContainText(NO_FENCE);
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  await setFake(page, { checkLists: list(false) } as unknown as Fake);
  await settings.getByRole("switch", { name: "Sandbox" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Tắt", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "sandbox_set")).length).toBe(1);
  await settings.getByRole("button", { name: "Quay lại" }).click();
  await expect(runAll(part)).toHaveAccessibleDescription(NO_FENCE);
});

// IKE-471: WebKitGTK stretched a box with both edges set and `height: fit-content`. The shared dialog must not hang on that keyword.
test("IKE-471: a short dialog is as tall as its content, whatever the engine makes of its height keyword", async ({ page }) => {
  await boot(page, world(mixed(), { viec: unmetViec(UNMET) }));
  await pressDone(page);
  const box = await question(page).evaluate(async (el: HTMLElement) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
    const { top, bottom } = el.getBoundingClientRect();
    const own = el.offsetHeight;
    // an engine that reads the keyword as `auto`
    el.style.height = "auto";
    const asAuto = el.offsetHeight;
    el.style.height = "max-content";
    return { own, asAuto, content: el.offsetHeight, top, off: (top + bottom) / 2 - innerHeight / 2 };
  });
  expect([box.asAuto, box.content]).toEqual([box.own, box.own]);
  // in the middle
  expect(Math.abs(box.off)).toBeLessThanOrEqual(1);
});

test("a Task of a remote host that cannot fence calls it a host, before the press", async ({ page }) => {
  await boot(page, {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    hostTasks: [],
    remote: { h1: { workflows: [], runs: [], gates: [], tasks: [task] } },
    executions: { "h1/tk-1": [exec] },
    checkLists: { local: { results: {} }, h1: { canFence: false, lists: [], results: { [FOLDER]: mixed() } } },
  });
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByRole("combobox", { name: "Host" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await page.getByTestId("host-tasks").getByTestId("task-tk-1").click();
  const part = partIn(page.getByTestId("task-detail"));
  const there = NO_FENCE.replace("Máy này", "Host này");
  await expect(part.getByRole("alert").filter({ hasText: there })).toHaveCount(1);
  await expect(part).not.toContainText(NO_FENCE);
  await expect(runAll(part)).toHaveAccessibleDescription(there);
});
