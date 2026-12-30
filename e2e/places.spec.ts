import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";

// V3-5 / IKE-381: the run queue on the Desktop (docs/v3-home-operations-spec.md 4E, AC136 to AC147, AC156, AC157, AC160, AC161, AC165).
// Written from the criteria and the contracts of 4E.9 before the screens exist. Test ids relied on: run-limit, run-limit-input, run-limit-save,
// run-limit-error, task-waiting, viec-give-waiting. The sentence of the fence has its table in `src/lib/places.check.ts`; here one line of it.

const NOW = "2026-12-23T10:00:00Z";
const REPO = "/r/app";
const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };

const TITLE = "Số lần chạy không giao diện cùng lúc";
const NOTE = "Lần chạy vượt giới hạn sẽ chờ chỗ. Terminal và tab Claude không tính. Hạ giới hạn không dừng lần chạy đang đi.";
const OLD_HOST = "Host này chưa có giới hạn lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const WAITS = "Đang chờ chỗ chạy trên Máy này. Tự chạy khi có chỗ.";
const UNFENCED = "Host này không có hàng rào: lần chạy có thể bắt đầu khi bạn không ngồi máy.";
const GIVE_OFF = "Việc này đang có Lượt giao chờ chỗ chạy. Muốn giao lại thì hủy lệnh chờ ở Trang chủ.";

const task = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  prompt: `Prompt of ${title}`,
  cwd: REPO,
  repo: REPO,
  desired: "active",
  observed: "new",
  createdAt: "2026-12-23T08:00:00Z",
  updatedAt: "2026-12-23T08:00:00Z",
  legacy: null,
  decidedBy: "desktop",
  ...over,
});
const wait = (taskId: string, request: string, over: Record<string, unknown> = {}) => ({ task: taskId, request, askedAt: "2026-12-23T09:00:00Z", ...over });
/** One going of one: every headless start waits. */
const full = (over: Record<string, unknown> = {}) => ({ limit: 1, going: 1, waiting: [], removed: [], ...over });
/** A host that answers for its Tasks and runtimes. */
const base = (over: Record<string, unknown> = {}) => ({ hostTasks: [], places: { local: { going: 0 } }, ...over });

async function boot(page: Page, fake: Record<string, unknown> = {}, lang = "vi") {
  await installTauri(page, base(fake) as unknown as Fake);
  await page.addInitScript((l) => localStorage.setItem("iketerm.lang", l), lang);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

const lists = async (page: Page) => (await callsTo(page, "host_place_list")).map((c) => c.args?.hostId ?? "local");
const limits = async (page: Page) => (await callsTo(page, "host_place_limit")).map((c) => c.args);
const count = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;

// ---- Settings

const settingsOf = async (page: Page, open = "Cài đặt", nav = "Mục cài đặt") => {
  await page.getByRole("button", { name: open }).click();
  const settings = page.getByRole("region", { name: open });
  await settings.getByRole("navigation", { name: nav }).getByRole("button", { name: "Agent", exact: true }).click();
  return settings;
};
const limitLine = (page: Page) => page.getByTestId("run-limit");
const limitInput = (page: Page) => page.getByTestId("run-limit-input");
const limitSave = (page: Page) => page.getByTestId("run-limit-save");
const limitError = (page: Page) => page.getByTestId("run-limit-error");
/** The state and the error stand under the row's description, left of the field, not in the column of the control. */
async function underNote(page: Page, settings: Locator, part: Locator) {
  await expect
    .poll(async () => {
      const [note, box, field] = await Promise.all([settings.getByText(NOTE).boundingBox(), part.boundingBox(), limitInput(page).boundingBox()]);
      return !!note && !!box && !!field && box.y >= note.y + note.height - 1 && box.x < field.x;
    })
    .toBe(true);
}
const pickMachine = async (page: Page, name: string) => {
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name }).click();
};

test("AC136, AC138: the card shows the limit of the picked host and what goes, read when it opens, on a change of host and after a save", async ({ page }) => {
  await boot(page, { hosts: [H1], places: { local: { going: 2 }, h1: { limit: 4, going: 3 } } });
  const settings = await settingsOf(page);
  await expect(settings.getByText(TITLE).first()).toBeVisible();
  await expect(limitLine(page)).toContainText("Không giới hạn · đang chạy 2");
  await expect(settings.getByText(NOTE)).toBeVisible();
  await underNote(page, settings, limitLine(page));
  expect(await lists(page)).toEqual(["local"]);

  await pickMachine(page, "build-01");
  await expect(limitLine(page)).toContainText("Đang chạy 3/4");
  expect(await lists(page)).toEqual(["local", "h1"]);

  await limitInput(page).fill("5");
  await limitSave(page).click();
  await expect(limitLine(page)).toContainText("Đang chạy 3/5");
  expect(await limits(page)).toEqual([{ hostId: "h1", limit: 5 }]);
  expect(await lists(page)).toEqual(["local", "h1", "h1"]);
});

test("AC137: a whole number from 1 to 64 is saved, an empty field sends null, and anything else says so and sends nothing", async ({ page }) => {
  // a limit is set: a text read as "no limit" would then send null and take it away
  await boot(page, { places: { local: { going: 0, limit: 3 } } });
  const settings = await settingsOf(page);
  await expect(limitInput(page)).toHaveValue("3");
  for (const bad of ["0", "65", "1.5", "-1", "abc"]) {
    await limitInput(page).fill(bad);
    // the button is off for it; Enter saves through the same check
    await limitInput(page).press("Enter");
    expect(await limits(page), bad).toEqual([]);
    await expect(limitError(page), bad).toHaveText("Từ 1 đến 64");
  }
  expect(await limits(page)).toEqual([]);
  await underNote(page, settings, limitError(page));

  await limitInput(page).fill("64");
  await limitSave(page).click();
  await expect(limitLine(page)).toContainText("Đang chạy 0/64");
  await limitInput(page).fill("1");
  // AC160: Enter in the field saves; the Settings page stays where it is
  await limitInput(page).press("Enter");
  await expect(limitLine(page)).toContainText("Đang chạy 0/1");
  await limitInput(page).fill("");
  await limitSave(page).click();
  await expect(limitLine(page)).toContainText("Không giới hạn · đang chạy 0");
  expect(await limits(page)).toEqual([{ limit: 64 }, { limit: 1 }, { limit: null }]);
  await expect(page.getByRole("region", { name: "Cài đặt" })).toBeVisible();
});

test("AC160: Tab goes from the limit's field to Lưu, and Enter presses it", async ({ page }) => {
  await boot(page, { places: { local: { going: 0, limit: 3 } } });
  await settingsOf(page);
  await expect(limitInput(page)).toHaveValue("3");
  await limitInput(page).fill("5");
  await page.keyboard.press("Tab");
  await expect(limitSave(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(limitLine(page)).toContainText("Đang chạy 0/5");
  expect(await limits(page)).toEqual([{ limit: 5 }]);
});

test("AC139, AC157: on a host without the limit the field is off and says what to do", async ({ page }) => {
  await boot(page, { places: {} });
  await settingsOf(page);
  await expect(limitLine(page)).toContainText(OLD_HOST);
  await expect(limitInput(page)).toBeDisabled();
  await expect(limitSave(page)).toBeDisabled();
});

test("AC139: a read or a save that fails shows the host's words, and a refused save keeps what was typed", async ({ page }) => {
  await boot(page, { hosts: [H1], places: { local: { going: 0 }, h1: { error: { code: "internal", message: "database is locked" } } } });
  await settingsOf(page);
  await expect(limitInput(page)).toBeEnabled();
  await setFake(page, { hostFault: { local: { host_place_limit: { error: { code: "forbidden", message: "host từ chối giới hạn" } } } } } as unknown as Fake);
  await limitInput(page).fill("7");
  await limitSave(page).click();
  await expect(limitError(page)).toHaveText("host từ chối giới hạn");
  await expect(limitInput(page)).toHaveValue("7");

  await pickMachine(page, "build-01");
  await expect(page.getByText("database is locked").first()).toBeVisible();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
});

test("AC139: the answer of a save that is still out when another host is picked does not reach that host's row", async ({ page }) => {
  await boot(page, { hosts: [H1], places: { local: { going: 0 }, h1: { limit: 2, going: 1 } } });
  await settingsOf(page);
  await expect(limitInput(page)).toBeEnabled();
  await setFake(page, { hostFault: { local: { host_place_limit: { delayMs: 1500, error: "chậm và hỏng" } } } } as unknown as Fake);
  await limitInput(page).fill("9");
  await limitSave(page).click();
  await expect(limitInput(page)).toBeDisabled();
  await pickMachine(page, "build-01");
  await expect(limitLine(page)).toContainText("Đang chạy 1/2");
  await page.waitForTimeout(2000);
  await expect(limitLine(page)).toContainText("Đang chạy 1/2");
  await expect(page.getByText("chậm và hỏng")).toHaveCount(0);
  await expect(limitInput(page)).toHaveValue(/^(2)?$/);
});

// ---- "Task"

async function openTasks(page: Page) {
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  return page.getByTestId("host-tasks");
}
const view = (page: Page) => page.getByTestId("host-tasks");
const openTask = (page: Page, id: string) => view(page).getByTestId(`task-${id}`).click();
const detail = (page: Page) => view(page).getByTestId("task-detail");
const waitingLine = (page: Page) => view(page).getByTestId("task-waiting");
const cancelWait = (page: Page) => detail(page).getByRole("button", { name: "Hủy lệnh chờ" });
const run = (page: Page, name: "Chạy" | "Chạy lại") => detail(page).getByRole("button", { name, exact: true });
const confirmRun = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Chạy", exact: true }).click();

test("AC140, AC142: Chạy, Chạy lại and Task mới send canWait; a start that waits closes the dialog with a message and no error", async ({ page }) => {
  await boot(page, {
    hosts: [H1],
    hostTasks: [task("tk-new", "Chưa chạy"), task("tk-done", "Đã xong", { observed: "succeeded" })],
    remote: { h1: { workflows: [], runs: [], gates: [], tasks: [] } },
    executions: { "local/tk-done": [{ id: "e1", taskId: "tk-done", attempt: 1, state: "succeeded", observed: "exited" }] },
    places: { local: full(), h1: full() },
  });
  await openTasks(page);
  for (const [id, button] of [
    ["tk-new", "Chạy"],
    ["tk-done", "Chạy lại"],
  ] as const) {
    await openTask(page, id);
    await run(page, button).click();
    await confirmRun(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(WAITS).first()).toBeVisible();
    await expect(waitingLine(page)).toBeVisible();
    expect((await callsTo(page, "execution_run")).at(-1)!.args).toMatchObject({ task: id, canWait: true });
  }
  await expect(page.getByText("host đang chạy đủ")).toHaveCount(0);

  await page.getByRole("combobox", { name: "Host" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await view(page).getByRole("button", { name: "Task mới" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Tiêu đề" }).fill("Trên máy build");
  await dialog.getByRole("textbox", { name: "Yêu cầu" }).fill("Run the checks");
  await dialog.getByRole("textbox", { name: "Thư mục" }).fill("/srv/app");
  await dialog.getByRole("button", { name: "Chạy", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Đang chờ chỗ chạy trên build-01. Tự chạy khi có chỗ.").first()).toBeVisible();
  expect((await callsTo(page, "execution_run")).at(-1)!.args).toMatchObject({ hostId: "h1", canWait: true });
});

test("AC143: the message of a start that waits on a host with no fence says so", async ({ page }) => {
  await boot(page, { hostTasks: [task("tk-new", "Chưa chạy")], places: { local: full() }, sandbox: { off: true, onlyFenced: false } });
  await openTasks(page);
  await openTask(page, "tk-new");
  await run(page, "Chạy").click();
  await confirmRun(page);
  await expect(page.getByText(UNFENCED).first()).toBeVisible();
});

test("AC144: a start the host refuses shows the host's words, as before", async ({ page }) => {
  await boot(page, { hostTasks: [task("tk-new", "Chưa chạy")], places: { local: full() }, runError: "đã có 100 lần chạy chờ chỗ" });
  await openTasks(page);
  await openTask(page, "tk-new");
  await run(page, "Chạy").click();
  await confirmRun(page);
  await expect(page.getByText("đã có 100 lần chạy chờ chỗ").first()).toBeVisible();
  await expect(page.getByText("Đang chờ chỗ chạy")).toHaveCount(0);
});

test("AC146, AC160: a Task that waits says so with since when, has Hủy lệnh chờ and no Chạy, and the keyboard cancels it with no question", async ({
  page,
}) => {
  await boot(page, {
    hostTasks: [task("tk-w", "Đang chờ đó", { observed: "succeeded" }), task("tk-run", "Đang chạy đó", { observed: "running" })],
    executions: { "local/tk-w": [{ id: "e1", taskId: "tk-w", attempt: 1, state: "succeeded", observed: "exited" }] },
    places: { local: full({ waiting: [wait("tk-w", "rq-7"), wait("tk-run", "rq-8")] }) },
  });
  await openTasks(page);
  await expect(view(page).getByTestId("task-tk-w")).toContainText("Chờ chỗ chạy");
  await expect(view(page).getByTestId("task-tk-w")).toContainText("từ ");
  // a Task that runs is not waiting, whatever the list still says
  await expect(view(page).getByTestId("task-tk-run")).not.toContainText("Chờ chỗ chạy");
  await openTask(page, "tk-w");
  await expect(waitingLine(page)).toContainText("Chờ chỗ chạy từ ");
  await expect(run(page, "Chạy")).toHaveCount(0);
  await expect(run(page, "Chạy lại")).toHaveCount(0);
  // the host refuses a Plan of a waiting Task
  const propose = view(page).getByRole("button", { name: "Đề xuất Plan" });
  await expect(propose).toBeDisabled();
  // at 700 px the buttons of the detail stay inside it
  await page.setViewportSize({ width: 700, height: 700 });
  await expect
    .poll(async () => {
      const [d, b] = await Promise.all([detail(page).boundingBox(), cancelWait(page).boundingBox()]);
      return !!d && !!b && b.x >= d.x - 1 && b.x + b.width <= d.x + d.width + 1;
    })
    .toBe(true);

  await cancelWait(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  await expect.poll(async () => (await callsTo(page, "host_place_cancel")).map((c) => c.args)).toEqual([{ id: "rq-7" }]);
  await expect(waitingLine(page)).toHaveCount(0);
  await expect(run(page, "Chạy lại")).toBeVisible();
  await expect(propose).toBeEnabled();
  expect(await count(page, "task_cancel")).toBe(0);
});

test("AC146: a cancel of a wait that is over says it is over, and another refusal shows the host's words", async ({ page }) => {
  await boot(page, { hostTasks: [task("tk-w", "Đang chờ đó")], places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) } });
  await openTasks(page);
  await openTask(page, "tk-w");
  await expect(cancelWait(page)).toBeVisible();
  await setFake(page, { hostFault: { local: { host_place_cancel: { error: { code: "internal", message: "host bận" } } } } } as unknown as Fake);
  await cancelWait(page).click();
  await expect(page.getByText("host bận").first()).toBeVisible();

  // the host's own answer for an id it no longer has
  await setFake(page, { hostFault: {}, places: { local: full() } } as unknown as Fake);
  await cancelWait(page).click();
  await expect(page.getByText("Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ").first()).toBeVisible();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
});

test("AC146: a push that says the Task runs takes the wait off before the list is read again", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, { hostTasks: [task("tk-w", "Đang chờ đó")], places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) } });
  await openTasks(page);
  await expect(view(page).getByTestId("task-tk-w")).toContainText("Chờ chỗ chạy");
  const read = (await lists(page)).length;
  await emit(page, "task-event", { kind: "task.updated", task: task("tk-w", "Đang chờ đó", { observed: "running", updatedAt: NOW }) });
  await expect(view(page).getByTestId("task-tk-w")).not.toContainText("Chờ chỗ chạy");
  expect((await lists(page)).length).toBe(read);
});

test("AC146: while a Task waits, Nối vào Việc… is off, and on again when the wait is over", async ({ page }) => {
  // linking a waiting Task to a Việc makes the host drop its start (`assignee`)
  await boot(page, { viec: { cards: [] }, hostTasks: [task("tk-w", "Đang chờ đó")], places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) } });
  await openTasks(page);
  await openTask(page, "tk-w");
  const link = detail(page).getByRole("button", { name: "Nối vào Việc…" });
  await expect(waitingLine(page)).toBeVisible();
  await expect(link).toBeDisabled();
  await cancelWait(page).click();
  await expect(waitingLine(page)).toHaveCount(0);
  await expect(link).toBeEnabled();
});

test("AC146: Hủy lệnh chờ in Task is off until its cancel has answered, so a double click sends one", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, {
    hostTasks: [task("tk-w", "Đang chờ đó")],
    places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) },
    hostFault: { local: { host_place_cancel: { delayMs: 30_000 } } },
  });
  await openTasks(page);
  await openTask(page, "tk-w");
  await cancelWait(page).dblclick();
  await expect(cancelWait(page)).toBeDisabled();
  expect(await count(page, "host_place_cancel")).toBe(1);
  await page.clock.runFor(31_000);
  await expect(waitingLine(page)).toHaveCount(0);
  expect(await count(page, "host_place_cancel")).toBe(1);
});

/** The reads of the Task list made by "Task" (other callers of `task_list` ask for less, or for the running ones). */
const taskReads = async (page: Page) => (await callsTo(page, "task_list")).filter((c) => c.args?.limit === 200 && !c.args?.observed).length;

for (const how of ["answered", "failed"] as const)
  test(`AC147: "Task" asks for the Tasks only after the first list read has ${how}, and says Đang đọc… until then`, async ({ page }) => {
    await page.clock.install({ time: new Date(NOW) });
    await boot(page, {
      hostTasks: [task("tk-w", "Đang chờ đó")],
      places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) },
      hostFault: { local: { host_place_list: { delayMs: 30_000, ...(how === "failed" ? { error: "database is locked" } : {}) } } },
    });
    const before = await taskReads(page);
    await openTasks(page);
    await expect.poll(async () => (await lists(page)).length).toBeGreaterThan(0);
    await expect(view(page)).toContainText("Đang đọc…");
    expect(await taskReads(page)).toBe(before);
    await page.clock.runFor(31_000);
    await expect(view(page).getByTestId("task-tk-w")).toBeVisible();
    await expect(view(page)).not.toContainText("Đang đọc…");
    if (how === "failed") {
      // a failed list read shows nothing (4E.9): no host words, no waits, and the Task can be run; the host then refuses as in AC144
      await openTask(page, "tk-w");
      await expect(run(page, "Chạy")).toBeVisible();
      await expect(page.getByText("database is locked")).toHaveCount(0);
      await expect(view(page)).not.toContainText("Chờ chỗ chạy");
    } else await expect(view(page).getByTestId("task-tk-w")).toContainText("Chờ chỗ chạy");
  });

test("AC147: a push that comes before the Tasks are there is not lost: they are read once more and the row says it runs", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, {
    hostTasks: [task("tk-w", "Đang chờ đó")],
    places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) },
    hostFault: { local: { task_list: { delayMs: 30_000 } } },
  });
  const before = await taskReads(page);
  await openTasks(page);
  await expect.poll(() => taskReads(page)).toBe(before + 1);
  // the waiting start begins while that read is out
  const running = task("tk-w", "Đang chờ đó", { observed: "running", updatedAt: NOW });
  await setFake(page, { hostTasks: [running], places: { local: full({ going: 1 }) } } as unknown as Fake);
  await emit(page, "task-event", { kind: "task.updated", task: running });
  await page.clock.runFor(61_000);
  expect(await taskReads(page)).toBe(before + 2);
  await openTask(page, "tk-w");
  await expect(view(page).getByTestId("task-tk-w")).not.toContainText("Chờ chỗ chạy");
  await expect(detail(page).getByRole("button", { name: "Hủy", exact: true })).toBeVisible();
  await expect(run(page, "Chạy")).toHaveCount(0);
});

test("IKE-385: a push during the second read of the Tasks is not overwritten by that read, and the reads stop at three", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, { hostTasks: [task("tk-w", "Đang chờ đó")], hostFault: { local: { task_list: { delayMs: 30_000 } } } });
  const before = await taskReads(page);
  const reads = async () => (await taskReads(page)) - before;
  // the host's list keeps saying "new" to the end: only the push says the Task runs
  const push = (observed: string, updatedAt: string) =>
    emit(page, "task-event", { kind: "task.updated", task: task("tk-w", "Đang chờ đó", { observed, updatedAt }) });
  const row = view(page).getByTestId("task-tk-w");
  await openTasks(page);
  await expect.poll(reads).toBe(1);
  await push("new", "2026-12-23T08:00:00Z");
  await page.clock.runFor(30_500);
  await expect.poll(reads).toBe(2);
  await push("running", NOW);
  await expect(row).toContainText("Đang chạy");
  await page.clock.runFor(30_500);
  await expect.poll(reads).toBe(3);
  await expect(row).toContainText("Đang chạy");
  await push("running", NOW);
  await page.clock.runFor(95_000);
  expect(await reads()).toBe(3);
  await expect(row).toContainText("Đang chạy");
});

test("AC147: the list is read when Task opens, after its own actions and every 10 s while shown, and not when the window is hidden", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, { hostTasks: [task("tk-w", "Đang chờ đó")], places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) } });
  expect(await lists(page)).toEqual([]);
  await openTasks(page);
  await expect(view(page).getByTestId("task-tk-w")).toContainText("Chờ chỗ chạy");
  expect(await lists(page)).toEqual(["local"]);
  // a wait the host dropped goes within 10 s
  await setFake(page, { places: { local: full() } } as unknown as Fake);
  await page.clock.runFor(10_500);
  await expect(view(page).getByTestId("task-tk-w")).not.toContainText("Chờ chỗ chạy");
  expect((await lists(page)).length).toBe(2);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(30_000);
  expect((await lists(page)).length).toBe(2);
});

test("AC147: no list read and no connect goes to a picked host that is not connected, and an answer for a host no longer picked is dropped", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, {
    hosts: [H1],
    hostTasks: [task("tk-same", "Của máy này")],
    remote: { h1: { workflows: [], runs: [], gates: [], tasks: [task("tk-same", "Của máy build")] } },
    places: { local: full(), h1: full({ waiting: [wait("tk-same", "rq-1")] }) },
    hostFault: { h1: { host_place_list: { delayMs: 3000 } } },
  });
  await openTasks(page);
  const pick = async (name: string) => {
    await page.getByRole("combobox", { name: "Host" }).click();
    await page.getByRole("option", { name }).click();
  };
  await pick("build-01");
  await expect.poll(async () => (await lists(page)).includes("h1")).toBe(true);
  await pick("Máy này");
  await page.clock.runFor(4_000);
  await expect(view(page).getByTestId("task-tk-same")).toContainText("Của máy này");
  await expect(view(page).getByTestId("task-tk-same")).not.toContainText("Chờ chỗ chạy");

  await pick("build-01");
  await setFake(page, { hostFault: {} } as unknown as Fake);
  await page.clock.runFor(10_500);
  await expect(view(page).getByTestId("task-tk-same")).toContainText("Chờ chỗ chạy");
  await emit(page, "host-state", { hostId: "h1", state: "lost" });
  const reads = (await lists(page)).length;
  const connects = await count(page, "host_connect");
  await page.clock.runFor(30_000);
  expect((await lists(page)).length).toBe(reads);
  expect(await count(page, "host_connect")).toBe(connects);
});

test("AC157: on a host without the limit, Task shows nothing new and asks once while it is shown", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, { hostTasks: [task("tk-new", "Chưa chạy")], places: {} });
  await openTasks(page);
  await openTask(page, "tk-new");
  await expect(run(page, "Chạy")).toBeVisible();
  await page.clock.runFor(30_000);
  expect((await lists(page)).length).toBeLessThanOrEqual(1);
  await expect(view(page).getByText("chờ chỗ")).toHaveCount(0);
  await expect(waitingLine(page)).toHaveCount(0);
  await expect(page.getByText("host này chưa có giới hạn")).toHaveCount(0);
});

// ---- Giao

const viec = (over: Record<string, unknown> = {}) => ({
  item: {
    id: "wi-21",
    key: "VIEC-21",
    type: "task",
    parent: null,
    title: "Title 21",
    description: "Mô tả 21",
    criteria: "Tiêu chí 21",
    status: "todo",
    rev: 7,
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
    ...over,
  },
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
});
const chainTask = (id: string) => ({ id, title: "VIEC-21", desired: "active", state: "running", createdAt: NOW, updatedAt: NOW });
const linked = (...ids: string[]) => ({
  card: viec(),
  tasks: ids.map(chainTask),
  runs: [],
  plans: [],
  gates: [],
  wfruns: [],
  prs: [],
  diffTask: null,
  cut: [],
});

async function openGive(page: Page, fake: Record<string, unknown> = {}, vie: Record<string, unknown> = {}) {
  await installTauri(page, base({ viec: { hostRules: true, cards: [viec()], ...vie }, ...fake }) as unknown as Fake);
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
  });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByTestId("viec-view")).toBeVisible({ timeout: 15000 });
}
const dlg = (page: Page) => page.getByTestId("viec-give-dialog");
const give = (page: Page) => dlg(page).getByTestId("viec-give-confirm");
const fromMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Thao tác của VIEC-21", exact: true }).click();
  await page.getByTestId("viec-give").click();
  await expect(dlg(page)).toBeVisible();
};

test("AC140, AC141: a give that waits cancels nothing, moves the Việc to Đang làm, closes and says where it waits", async ({ page }) => {
  await openGive(page, { places: { local: full() } });
  await fromMenu(page);
  await give(page).click();
  await expect(dlg(page)).toHaveCount(0);
  await expect(page.getByText("Lượt giao VIEC-21 đang chờ chỗ chạy trên Máy này. Xem ở Trang chủ.").first()).toBeVisible();
  expect((await callsTo(page, "execution_run"))[0].args).toMatchObject({ canWait: true });
  expect(await count(page, "task_cancel")).toBe(0);
  expect(await count(page, "host_item_move")).toBe(1);
});

test("AC141: when the move fails the dialog stays, says the Lượt giao waits with the host's words, and does not say it runs", async ({ page }) => {
  await openGive(page, { places: { local: full() } }, { fail: { host_item_move: { code: "exists", message: "Việc đã thay đổi" } } });
  await fromMenu(page);
  await give(page).click();
  await expect(dlg(page).getByTestId("viec-give-error")).toContainText(
    "Lượt giao đang chờ chỗ chạy, nhưng chưa chuyển được Việc sang Đang làm: Việc đã thay đổi",
  );
  await expect(dlg(page)).not.toContainText("đang chạy");
  await expect(dlg(page)).toBeVisible();
  // the error is out: a toast of the same give would be out with it
  await expect(page.getByText("Lượt giao VIEC-21 đang chờ chỗ chạy trên Máy này. Xem ở Trang chủ.")).toHaveCount(0);
  expect(await count(page, "task_cancel")).toBe(0);
  expect(await count(page, "host_item_move")).toBe(1);
});

test("AC145: a Việc with any Lượt giao that waits cannot be given again", async ({ page }) => {
  await openGive(page, { places: { local: full({ waiting: [wait("tk-old", "rq-1")] }) } }, { details: { "wi-21": linked("tk-new", "tk-old") } });
  await fromMenu(page);
  await expect(dlg(page).getByTestId("viec-give-waiting")).toHaveText(GIVE_OFF);
  await expect(give(page)).toBeDisabled();
  expect(await count(page, "execution_run")).toBe(0);
});

test("AC145: a wait made after the dialog opened stops the send: an alert says why and nothing is made", async ({ page }) => {
  await openGive(page, { places: { local: full() } }, { details: { "wi-21": linked("tk-old") } });
  await fromMenu(page);
  await expect(give(page)).toBeEnabled();
  await setFake(page, { places: { local: full({ waiting: [wait("tk-old", "rq-1")] }) } } as unknown as Fake);
  await give(page).click();
  await expect(dlg(page)).toContainText(GIVE_OFF);
  expect(await count(page, "worktree_add")).toBe(0);
  expect(await count(page, "task_create")).toBe(0);
  expect(await count(page, "execution_run")).toBe(0);
});

test("AC145, AC165: when the list cannot be read, or the host refuses both reads, Giao stays off and shows the host's words once", async ({ page }) => {
  const words = "host chưa chấp nhận Desktop này";
  await openGive(
    page,
    { places: { local: { error: { code: "forbidden", message: words } } } },
    { fail: { host_item_detail: { code: "forbidden", message: words } } },
  );
  await fromMenu(page);
  await expect(dlg(page).getByText(words)).toHaveCount(1);
  await expect(give(page)).toBeDisabled();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
});

test("AC157: on a host without the limit, Giao is as before", async ({ page }) => {
  await openGive(page, { places: {} });
  await fromMenu(page);
  await give(page).click();
  await expect(dlg(page)).toHaveCount(0);
  expect(await count(page, "execution_run")).toBe(1);
  await expect(page.getByText("chờ chỗ")).toHaveCount(0);
});

// ---- the timeline and English

test("AC156: the timeline and its Task filter say what waited, what was dropped and the limit, with the Task's id and no request or Desktop id", async ({
  page,
}) => {
  const ev = (seq: number, type: string, data: Record<string, unknown>) => ({ seq, ts: `2026-12-23T09:0${seq}:00Z`, session: null, type, data });
  await boot(page, {
    timeline: [
      ev(1, "place.asked", { request: "rq-secret", task: "tk-1" }),
      ev(2, "place.removed", { request: "rq-secret", task: "tk-2", reason: "old" }),
      ev(3, "place.removed", { request: "rq-secret", task: "tk-3", reason: "cancelled" }),
      ev(4, "place.limit", { limit: 3, by: "desktop-secret" }),
      ev(5, "place.limit", { limit: null, by: "desktop-secret" }),
    ],
  });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Dòng thời gian", exact: true }).click();
  const timeline = page.getByTestId("host-timeline");
  const rows = timeline.getByTestId("timeline-event");
  await expect(rows).toHaveCount(5);
  const check = async () => {
    for (const text of [
      "tk-1 · Chờ chỗ chạy",
      "tk-2 · Không chạy: Đã chờ quá 24 giờ",
      "tk-3 · Đã hủy lệnh chờ",
      "Giới hạn lần chạy: 3",
      "Giới hạn lần chạy: không giới hạn",
    ])
      await expect(timeline.getByText(text).first()).toBeVisible();
    await expect(timeline).not.toContainText("secret");
  };
  await check();
  await timeline.getByRole("group", { name: "Loại sự kiện" }).getByRole("button", { name: "Task và lần chạy" }).click();
  // the filtered read goes out after the click: wait for it
  await expect.poll(async () => (await callsTo(page, "events_page")).at(-1)?.args.page.kinds).toContain("place.");
  await expect(rows).toHaveCount(5);
  await check();
});

test("AC161: with the app in English the limit row, the waiting Task and its button are English", async ({ page }) => {
  await boot(page, { hostTasks: [task("tk-w", "Waits")], places: { local: full({ waiting: [wait("tk-w", "rq-7")] }) } }, "en");
  const settings = await settingsOf(page, "Settings", "Settings sections");
  await expect(settings.getByText("Headless runs at once").first()).toBeVisible();
  await expect(limitLine(page)).toContainText("1/1 running");
  await expect(settings.getByText("A run over the limit waits for a place. Terminals and Claude tabs do not count.", { exact: false })).toBeVisible();
  await limitInput(page).fill("0");
  await limitInput(page).press("Enter");
  await expect(limitError(page)).toHaveText("From 1 to 64");
  // Esc in a field only leaves the field; the second one leaves Settings
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("group", { name: "View" }).first().getByRole("button", { name: "Agents" }).click();
  await page.locator('button:has([data-testid="view-hosttasks"])').click();
  await view(page).getByTestId("task-tk-w").click();
  await expect(waitingLine(page)).toContainText("Waiting for a place since ");
  await expect(detail(page).getByRole("button", { name: "Cancel waiting start" })).toBeVisible();
});
