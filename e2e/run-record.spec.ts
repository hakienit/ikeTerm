import { expect, test, type Locator, type Page } from "@playwright/test";
import { t } from "./design-frame";
import { callsTo, emit, installTauri, releaseHost, setFake, type Fake } from "./mock";

// V3-7 / IKE-388: the record of a run and the switch (docs/v3-home-operations-spec.md 4G, AC203 to AC232).
// Written from the criteria and the contracts of 4G.9. The two tables of AC210 and AC217 are in `src/lib/transcript.check.ts`;
// here one line of each. Test ids relied on: run-record, run-record-{id}, run-record-pick, -state, -note, -unfenced, -row, -none,
// -error, -new; record-keep, -open, -said, -again, -error; records-notice.

const NOW = "2026-12-24T09:00:00Z";
const TITLE = "Sửa đăng nhập";
const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
const NOTE_PROOF = "Bản ghi là những gì host nhận từ agent, không phải bằng chứng.";
const NOTE_LEFT_OUT = "là chỗ bộ lọc đã xóa. Lời nhắc và suy nghĩ của agent không nằm trong bản ghi.";
const UNFENCED_RUN = "Lần chạy này không có hàng rào: nó có thể đã sửa hoặc xóa bản ghi.";
const UNFENCED_HOST = "Host này không có hàng rào: một lần chạy có thể đọc, sửa, xóa mọi bản ghi trên host.";
const KEPT_WHAT =
  "Khi bật, lời của agent, lệnh công cụ và kết quả được lưu trên host này, tối đa 30 ngày và 200 MiB. Bí mật ikeTerm biết hoặc nhận ra được lọc; mã nguồn thì không.";
const OLD_HOST = "Host này chưa lưu bản ghi. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const ASK =
  "Tắt và xóa mọi bản ghi đang lưu trên Máy này? Lần chạy đang đi cũng mất bản ghi. Bật lại không lấy lại được. Bản ghi riêng của Claude Code, kết quả cuối của lần chạy và bản sao lưu vẫn còn: nếu lộ khóa, hãy thay khóa ở nơi cấp.";
const NOTICE = "ikeTerm giờ lưu bản ghi các lần chạy không có terminal trên máy này.";

// ---- fixtures

const entry = (n: number, kind: string, more: Record<string, unknown> = {}) => ({ n, at: NOW, kind, ...more });
const said = (n: number, text: string, more: Record<string, unknown> = {}) => entry(n, "text", { text, ...more });
const call = (n: number, id: string, tool: string, text: string, more: Record<string, unknown> = {}) => entry(n, "call", { call: id, tool, text, ...more });
const result = (n: number, id: string, text: string, more: Record<string, unknown> = {}) => entry(n, "result", { call: id, text, ...more });
const record = (state: string, entries: unknown[] = [], more: Record<string, unknown> = {}) => ({ state, entries, ...more });

const exec = (id: string, attempt: number, more: Record<string, unknown> = {}) => ({
  id,
  taskId: "tk-1",
  attempt,
  state: "succeeded",
  observed: "exited",
  mode: "headless",
  ...more,
});
const task = (id: string, title: string) => ({
  id,
  title,
  prompt: "",
  cwd: "/r/app",
  repo: null,
  desired: "active",
  observed: "succeeded",
  createdAt: NOW,
  updatedAt: NOW,
  legacy: null,
});
/** This machine's host with the Task "tk-1", its runs and their records. */
const world = (
  runs: Record<string, unknown>,
  executions: unknown[] = [exec("e1", 1)],
  local: Record<string, unknown> = {},
  more: Record<string, unknown> = {},
) => ({ hostTasks: [task("tk-1", TITLE)], executions: { "local/tk-1": executions }, records: { local: { runs, ...local } }, ...more });

const plan = (steps: { key: string; title: string; task?: string }[]) => ({
  id: "pl-1",
  taskId: "tk-1",
  state: "running",
  execution: null,
  createdAt: NOW,
  steps: steps.map((s) => ({ prompt: "p", dependsOn: [], gate: false, state: "running", ...s })),
});

const workflowRun = (stepTask: string) => ({
  id: "wr-1",
  workflowId: "wf",
  name: "Release",
  taskId: "tk-root",
  state: "running",
  ticket: "",
  createdAt: NOW,
  decidedBy: "desktop",
  trace: {},
  stages: [{ id: "build", name: "Build", state: "running", round: 0, manual: false, steps: [{ id: "st-a", role: "dev", state: "running", task: stepTask }] }],
});

// a Việc of this machine's host, as `viec-board.spec.ts` builds one
const viecWorld = (over: Record<string, unknown>) => {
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
    repo: null,
    repoId: null,
    decidedBy: "desktop",
    deciderId: "d1",
    decidedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const card = { item, newest: null, linked: 0, needsYou: false, why: [], cost: { usd: 0, runs: 0, costed: 0, pruned: 0 }, pr: null };
  const detail = { card, tasks: [], runs: [], plans: [], gates: [], wfruns: [], prs: [], diffTask: null, cut: [], ...over };
  return { cards: [card], details: { "wi-a": detail } };
};
const viecRun = (id: string, attempt: number, mode: string) => ({
  id,
  task: "tk-1",
  attempt,
  desired: "stopped",
  observed: "exited",
  outcome: "succeeded",
  runPhase: null,
  mode,
  runtime: "claude",
  startedAt: NOW,
  endedAt: NOW,
  exitCode: 0,
  costUsd: 1,
  turns: 3,
  failure: null,
  limitKind: null,
  limitResetsAt: null,
});

/** A closed fold shows one line made from the first 500 characters: a marker is after those only when the body is there. */
const PAST_THE_LINE = "x ".repeat(300);

// ---- the app

type Boot = { lang?: "vi" | "en"; told?: boolean; clock?: boolean; seed?: Record<string, string> };
async function boot(page: Page, fake: Record<string, unknown>, o: Boot = {}) {
  if (o.clock) await page.clock.install({ time: new Date(NOW) });
  await installTauri(page, fake as unknown as Fake);
  await page.addInitScript(
    ([seed]) => {
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v as string);
    },
    [{ "iketerm.lang": o.lang ?? "vi", ...(o.told === false ? {} : { "iketerm.recordsTold": "1" }), ...o.seed }] as const,
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

const agentsTab = async (page: Page, tab: string, lang: "vi" | "en" = "vi") => {
  const w = lang === "vi" ? (s: string) => s : (s: string) => t(s);
  await page
    .getByRole("group", { name: w("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: w("Cách xem"), exact: true })
    .getByRole("button", { name: w(tab), exact: true })
    .click();
};
const view = (page: Page) => page.getByTestId("host-tasks");
const openTask = async (page: Page, lang: "vi" | "en" = "vi", id = "tk-1") => {
  await agentsTab(page, "Task", lang);
  await view(page).getByTestId(`task-${id}`).click();
};
const button = (page: Page, id: string) => page.getByTestId(`run-record-${id}`);
const openRecord = async (page: Page, run = "e1") => {
  await openTask(page);
  await button(page, run).click();
};
/** The Task view, opened on a clock the test drives. */
async function openViecDetail(page: Page, fake: Record<string, unknown>) {
  await boot(page, fake, { seed: { "iketerm.agentsLayout": "tasks", "iketerm.tasksLayout": "board", "iketerm.viecSeen": "1" } });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true }).click();
  await page.getByRole("menuitem", { name: "Mở chi tiết" }).click();
  const detail = page.getByTestId("viec-detail");
  await expect(detail).toBeVisible();
  return detail;
}

// ---- the dialog

const dlg = (page: Page) => page.getByTestId("run-record");
const rows = (page: Page) => page.getByTestId("run-record-row");
const stateLine = (page: Page) => page.getByTestId("run-record-state");
const none = (page: Page) => page.getByTestId("run-record-none");
const failed = (page: Page) => page.getByTestId("run-record-error");
const newer = (page: Page) => page.getByTestId("run-record-new");
const folds = (row: Locator) => row.locator("button[aria-expanded]");
const retry = (page: Page) => failed(page).getByRole("button", { name: "Thử lại" });

const args = async (page: Page, cmd: string) => (await callsTo(page, cmd)).map((c) => (c.args ?? {}) as Record<string, any>);
const gets = (page: Page) => args(page, "host_transcript_get");
const keeps = (page: Page) => args(page, "host_transcript_keep");
const writes = async (page: Page) => (await keeps(page)).filter((a) => a.keep !== undefined && a.keep !== null);
const getCount = async (page: Page) => (await gets(page)).length;
const keepCount = async (page: Page) => (await keeps(page)).length;
const waitGets = (page: Page, n: number) => expect.poll(() => getCount(page), { timeout: 8_000 }).toBe(n);

/** Changes a record of this machine's host while the app runs (`setFake` would replace every record). */
const putRun = (page: Page, id: string, run: unknown) =>
  page.evaluate(([i, r]) => void ((window as any).__fake.state.records.local.runs[i as string] = r), [id, run] as const);
const dropRun = (page: Page, id: string) => page.evaluate((i) => void delete (window as any).__fake.state.records.local.runs[i], id);
const say = (page: Page, id: string, e: unknown, host = "local") =>
  page.evaluate(([h, i, x]) => void (window as any).__fake.state.records[h as string].runs[i as string].entries.push(x), [host, id, e] as const);
const setRecords = (page: Page, patch: Record<string, unknown>, host = "local") =>
  page.evaluate(([h, p]) => void Object.assign((window as any).__fake.state.records[h as string], p), [host, patch] as const);
const fault = (page: Page, faults: unknown) => setFake(page, { hostFault: faults } as unknown as Fake);
const hide = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

/** Stops the app's clock: a delayed answer then stays out until the test steps it, however slow the machine is. */
const freeze = (page: Page) => page.clock.pauseAt(new Date(Date.parse(NOW) + 600_000));
/** Lets 3 s of the app's clock pass: one round of a going record. */
const tick = (page: Page) => page.clock.runFor(3_100);

// ---- Settings

async function openCard(page: Page, lang: "vi" | "en" = "vi") {
  const w = lang === "vi" ? (s: string) => s : (s: string) => t(s);
  await page
    .getByRole("button", { name: w("Cài đặt") })
    .first()
    .click();
  const settings = page.getByRole("region", { name: w("Cài đặt") });
  await settings
    .getByRole("navigation", { name: w("Mục cài đặt") })
    .getByRole("button", { name: "Agent", exact: true })
    .click();
  return settings;
}
const pickMachine = async (page: Page, name: string) => {
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name }).click();
};
const keep = (page: Page) => page.getByTestId("record-keep");
const keepSaid = (page: Page) => page.getByTestId("record-keep-said");
const keepError = (page: Page) => page.getByTestId("record-keep-error");
const again = (page: Page) => page.getByTestId("record-keep-again");
const question = (page: Page) => page.locator("[data-confirm]");
const turnOff = async (page: Page) => {
  await keep(page).click();
  await question(page).getByRole("button", { name: "Tắt và xóa" }).click();
};
const cardRetry = (page: Page) => page.getByRole("region", { name: "Cài đặt" }).getByRole("button", { name: "Thử lại" });
/** The names of the arguments of every `host_transcript_keep`, read in the page: a key that is there with no value counts too. */
const keepKeys = (page: Page) =>
  page.evaluate(() => (window as any).__fake.calls.filter((c: any) => c.cmd === "host_transcript_keep").map((c: any) => Object.keys(c.args ?? {})));
const notice = (page: Page) => page.getByTestId("records-notice");
const toldFlag = (page: Page) => page.evaluate(() => localStorage.getItem("iketerm.recordsTold"));

// ---- opening

test("AC203: in Task a run without a terminal has Bản ghi; a terminal, an interactive or a run with no mode has none", async ({ page }) => {
  await boot(
    page,
    world({ e1: record("kept") }, [
      exec("e1", 1),
      exec("e2", 2, { mode: "terminal" }),
      exec("e3", 3, { mode: "interactive" }),
      exec("e4", 4, { mode: undefined }),
    ]),
  );
  await openTask(page);
  await expect(view(page).getByTestId("task-exec-1").getByTestId("run-record-e1")).toHaveText("Bản ghi");
  for (const n of [2, 3, 4]) {
    const line = view(page).getByTestId(`task-exec-${n}`);
    await expect(line).toBeVisible();
    await expect(line.getByTestId(`run-record-e${n}`)).toHaveCount(0);
  }
});

test("AC203: on the Việc page only a run without a terminal has Bản ghi", async ({ page }) => {
  const runs = [viecRun("ex-h", 1, "headless"), viecRun("ex-t", 2, "terminal"), viecRun("ex-i", 3, "interactive")];
  const detail = await openViecDetail(page, { viec: viecWorld({ runs }), records: { local: { runs: {} } } });
  await expect(detail.getByTestId("run-record-ex-h")).toHaveText("Bản ghi");
  await expect(detail.getByTestId("viec-run-cost-ex-t")).toBeVisible();
  await expect(detail.getByTestId("run-record-ex-t")).toHaveCount(0);
  await expect(detail.getByTestId("run-record-ex-i")).toHaveCount(0);
});

test("AC204, AC205: a Plan step reads nothing before the press, then opens its newest run without a terminal and offers each of them", async ({ page }) => {
  await boot(page, {
    hostTasks: [task("tk-1", TITLE), task("tk-s", "Bước đọc mã"), task("tk-n", "Bước chỉ có terminal")],
    executions: {
      "local/tk-s": [exec("s1", 1), exec("s2", 2), exec("s3", 3, { mode: "terminal" })],
      "local/tk-n": [exec("n1", 1, { mode: "terminal" })],
    },
    plans: {
      local: [
        plan([
          { key: "a", title: "Đọc mã", task: "tk-s" },
          { key: "b", title: "Chạy tay", task: "tk-n" },
          { key: "c", title: "Chưa có Task" },
        ]),
      ],
    },
    records: { local: { runs: { s1: record("kept", [said(1, "lời của lần một")]), s2: record("kept", [said(1, "lời của lần hai")]) } } },
  });
  await openTask(page);
  const step = (key: string) => view(page).getByTestId(`plan-step-${key}`);
  await expect(step("a").getByTestId("run-record-tk-s")).toBeVisible();
  await expect(step("c")).toBeVisible();
  await expect(step("c").getByRole("button")).toHaveCount(0);
  expect((await args(page, "task_get")).filter((a) => a.id === "tk-s" || a.id === "tk-n")).toEqual([]);
  expect(await gets(page)).toEqual([]);

  await step("a").getByTestId("run-record-tk-s").click();
  await expect(rows(page)).toHaveText(["lời của lần hai"]);
  await expect(dlg(page).getByRole("heading")).toHaveText("Bản ghi · Bước đọc mã");
  // the picker names the run, so the line under it holds the host alone
  await expect(dlg(page).getByText("Máy này", { exact: true })).toBeVisible();
  await expect(dlg(page)).not.toContainText("· Máy này");
  await page.getByTestId("run-record-pick").getByRole("combobox").click();
  await expect(page.getByRole("option")).toHaveText(["Lần 2", "Lần 1"]);
  await page.getByRole("option", { name: "Lần 1" }).click();
  await expect(rows(page)).toHaveText(["lời của lần một"]);
  await expect(page.getByTestId("run-record-pick")).toContainText("Lần 1");
  await expect(dlg(page)).not.toContainText("· Máy này");
  expect((await gets(page)).map((a) => a.execution)).not.toContain("s3");
  // the list of the picker takes an Escape of its own while it is still there
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);

  const read = await getCount(page);
  await step("b").getByTestId("run-record-tk-n").click();
  await expect(none(page)).toHaveText("Bước này chưa có lần chạy có bản ghi");
  await expect(page.getByTestId("run-record-pick")).toHaveCount(0);
  expect(await getCount(page)).toBe(read);
});

test("AC204: a step of a Plan on the Việc page reads nothing before the press and shows its only run with no picker", async ({ page }) => {
  const plans = [
    {
      id: "pl-1",
      task: "tk-1",
      state: "running",
      createdAt: NOW,
      stepsCut: false,
      steps: [{ key: "a", title: "Đọc mã", state: "running", gate: false, task: "tk-s" }],
    },
  ];
  const detail = await openViecDetail(page, {
    viec: viecWorld({ plans }),
    hostTasks: [task("tk-s", "Bước đọc mã")],
    executions: { "local/tk-s": [exec("s1", 1)] },
    records: { local: { runs: { s1: record("kept", [said(1, "đã đọc xong")]) } } },
  });
  await expect(detail.getByTestId("run-record-tk-s")).toBeVisible();
  expect((await args(page, "task_get")).filter((a) => a.id === "tk-s")).toEqual([]);
  expect(await gets(page)).toEqual([]);
  await detail.getByTestId("run-record-tk-s").click();
  await expect(rows(page)).toHaveText(["đã đọc xong"]);
  await expect(page.getByTestId("run-record-pick")).toHaveCount(0);
});

test("AC204: a step of a workflow run opens its record, and the dialog keeps it when the step gets another Task under it", async ({ page }) => {
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [workflowRun("tk-s")],
    hostTasks: [task("tk-s", "Bước đọc mã"), task("tk-new", "Bước làm lại")],
    executions: { "local/tk-s": [exec("s1", 1)], "local/tk-new": [exec("new1", 1)] },
    records: { local: { runs: { s1: record("kept", [said(1, "lời của Task cũ")]), new1: record("kept", [said(1, "lời của Task mới")]) } } },
  });
  await agentsTab(page, "Quy trình");
  await page.getByTestId("run-wr-1").click();
  const stage = page.getByTestId("run-stage-build");
  await expect(stage.getByTestId("run-record-tk-s")).toBeVisible();
  expect(await gets(page)).toEqual([]);
  expect((await args(page, "task_get")).filter((a) => a.id === "tk-s")).toEqual([]);
  await stage.getByTestId("run-record-tk-s").click();
  await expect(rows(page)).toHaveText(["lời của Task cũ"]);

  await setFake(page, { wfRuns: [workflowRun("tk-new")] } as unknown as Fake);
  await emit(page, "task-event", { kind: "wfrun.stage", task: {}, execution: null, run: workflowRun("tk-new") });
  await expect(page.getByTestId("run-record-tk-new")).toHaveCount(1);
  await expect(rows(page)).toHaveText(["lời của Task cũ"]);
  await expect(dlg(page).getByRole("heading")).toHaveText("Bản ghi · Bước đọc mã");
  expect((await gets(page)).map((a) => a.execution)).not.toContain("new1");
});

test("AC204, AC219: a step whose Task cannot be read says the host's words, reads no record, and Thử lại reads both", async ({ page }) => {
  await boot(page, {
    hostTasks: [task("tk-1", TITLE), task("tk-s", "Bước đọc mã")],
    executions: { "local/tk-s": [exec("s1", 1)] },
    plans: { local: [plan([{ key: "a", title: "Đọc mã", task: "tk-s" }])] },
    records: { local: { runs: { s1: record("kept", [said(1, "đã đọc xong")]) } } },
  });
  await openTask(page);
  await expect(button(page, "tk-s")).toBeVisible();
  await fault(page, { local: { task_get: { error: "database is locked" } } });
  await button(page, "tk-s").click();
  await expect(failed(page)).toContainText("database is locked");
  expect(await gets(page)).toEqual([]);
  await fault(page, {});
  await retry(page).click();
  await expect(rows(page)).toHaveText(["đã đọc xong"]);
  await expect(failed(page)).toHaveCount(0);
});

test("AC205: a Task that cannot be read is named by its id and the record still shows, with no error", async ({ page }) => {
  const detail = await openViecDetail(page, {
    viec: viecWorld({ runs: [viecRun("ex-h", 1, "headless")] }),
    records: { local: { runs: { "ex-h": record("kept", [said(1, "vẫn đọc được")]) } } },
  });
  await detail.getByTestId("run-record-ex-h").click();
  await expect(rows(page)).toHaveText(["vẫn đọc được"]);
  await expect(dlg(page).getByRole("heading")).toHaveText("Bản ghi · tk-1");
  await expect(dlg(page)).toContainText("Máy này");
  await expect(failed(page)).toHaveCount(0);
});

// ---- entries

test("AC206: entries show in the order read, each result under its own call, and a kind the app does not know says so", async ({ page }) => {
  const entries = [
    said(1, "Tôi đọc tệp trước."),
    call(2, "c1", "Read", `src/login.ts\n${PAST_THE_LINE}ĐUÔI-ĐẦU-VÀO`),
    call(3, "c2", "Bash", "npm test"),
    result(4, "c2", "kết quả của Bash"),
    result(5, "c1", "kết quả của Read"),
    entry(6, "denied", { tool: "WebFetch" }),
    entry(7, "gap", { why: "busy", count: 3 }),
    entry(8, "thinking", { text: "điều app chưa biết" }),
    entry(9, "end", { outcome: "succeeded", exitCode: 0 }),
  ];
  await boot(page, world({ e1: record("kept", entries) }));
  await openRecord(page);
  await expect(rows(page)).toHaveCount(7);
  await expect(rows(page).nth(0)).toHaveText("Tôi đọc tệp trước.");
  await expect(rows(page).nth(1)).toContainText("Read");
  await expect(rows(page).nth(1)).toContainText("src/login.ts");
  await expect(rows(page).nth(1)).toContainText("kết quả của Read");
  await expect(rows(page).nth(1)).not.toContainText("ĐUÔI-ĐẦU-VÀO");
  await expect(rows(page).nth(2)).toContainText("Bash");
  await expect(rows(page).nth(2)).toContainText("kết quả của Bash");
  await expect(rows(page).nth(3)).toHaveText("Bị từ chối: WebFetch");
  await expect(rows(page).nth(4)).toHaveText("Thiếu 3 tin: agent nói nhanh hơn host kịp ghi");
  await expect(rows(page).nth(5)).toHaveText("Mục app này chưa đọc được");
  await expect(rows(page).nth(6)).toHaveText("Kết thúc: xong");
  const kinds = await rows(page).evaluateAll((list) => list.map((li) => li.getAttribute("data-kind")));
  expect([0, 1, 2, 3, 4, 6].map((i) => kinds[i])).toEqual(["text", "call", "call", "denied", "gap", "end"]);
});

test("AC206: a refused tool has a look of its own, so an agent's words that say the same do not look like it", async ({ page }) => {
  await boot(page, world({ e1: record("kept", [said(1, "Bị từ chối: Bash"), entry(2, "denied", { tool: "Bash" })]) }));
  await openRecord(page);
  await expect(rows(page)).toHaveText(["Bị từ chối: Bash", "Bị từ chối: Bash"]);
  await expect(rows(page).nth(0).locator("svg")).toHaveCount(0);
  await expect(rows(page).nth(1).locator("svg")).toHaveCount(1);
  const colour = (i: number) =>
    rows(page)
      .nth(i)
      .getByText("Bị từ chối")
      .evaluate((el) => getComputedStyle(el).color);
  expect(await colour(1)).not.toBe(await colour(0));
});

test("AC207: a call's input and result are folded and open to the whole text; an error says Lỗi; a result with no call shows alone", async ({ page }) => {
  const entries = [
    call(1, "c1", "Bash", `npm test\n${PAST_THE_LINE}--grep đăng-nhập`),
    result(2, "c1", `1 failed\n${PAST_THE_LINE}chi tiết ở cuối`, { error: true }),
    result(3, "mồ-côi", "kết quả không có lệnh"),
    call(4, "c2", "Read", "a.ts"),
  ];
  await boot(page, world({ e1: record("kept", entries) }));
  await openRecord(page);
  await expect(rows(page)).toHaveCount(3);
  const first = rows(page).nth(0);
  await expect(folds(first)).toHaveCount(2);
  for (const i of [0, 1]) await expect(folds(first).nth(i)).toHaveAttribute("aria-expanded", "false");
  await expect(first).not.toContainText("--grep");
  await expect(first).not.toContainText("chi tiết ở cuối");
  await expect(first).toContainText("Lỗi");
  await folds(first).nth(0).click();
  await expect(folds(first).nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(first).toContainText("--grep đăng-nhập");
  await expect(first).not.toContainText("chi tiết ở cuối");
  await folds(first).nth(1).click();
  await expect(first).toContainText("chi tiết ở cuối");
  await folds(first).nth(0).click();
  await expect(first).not.toContainText("--grep");
  await expect(rows(page).nth(1)).toHaveAttribute("data-kind", "result");
  await expect(rows(page).nth(1)).toContainText("kết quả không có lệnh");
  await expect(rows(page).nth(2)).toContainText("Bản ghi không có kết quả");
  await expect(rows(page).nth(2)).not.toContainText("Chưa có kết quả");
});

test("AC207: while the record goes a call with no result reads Chưa có kết quả", async ({ page }) => {
  await boot(page, world({ e1: record("going", [call(1, "c1", "Bash", "npm test")]) }));
  await openRecord(page);
  await expect(rows(page)).toContainText(["Chưa có kết quả"]);
});

test("AC208: an entry with a part left out shows its start, how much is left out, then its end", async ({ page }) => {
  const cut = { left: 2048, tail: "PHẦN-CUỐI" };
  await boot(
    page,
    world({
      e1: record("kept", [said(1, "PHẦN-ĐẦU", cut), call(2, "c1", "Bash", "cmd"), result(3, "c1", "ĐẦU-KẾT-QUẢ", { left: 2048, tail: "CUỐI-KẾT-QUẢ" })]),
    }),
  );
  await openRecord(page);
  await expect(rows(page).nth(0)).toHaveText(/PHẦN-ĐẦU\s*Đã bỏ 2\.0 KB ở giữa\s*PHẦN-CUỐI/);
  await folds(rows(page).nth(1)).nth(1).click();
  await expect(rows(page).nth(1).locator("pre")).toHaveText(/ĐẦU-KẾT-QUẢ\s*Đã bỏ 2\.0 KB ở giữa\s*CUỐI-KẾT-QUẢ/);
});

test("AC209: a sub-agent's entry is indented and marked Tác tử phụ, and its id is not shown", async ({ page }) => {
  await boot(page, world({ e1: record("kept", [said(1, "của agent chính"), said(2, "của tác tử", { sub: "toolu-9911" })]) }));
  await openRecord(page);
  await expect(rows(page).nth(1)).toContainText("Tác tử phụ");
  await expect(rows(page).nth(0)).not.toContainText("Tác tử phụ");
  await expect(dlg(page)).not.toContainText("toolu-9911");
  const x = async (i: number) =>
    (await rows(page)
      .nth(i)
      .getByText(/của (agent|tác tử)/)
      .boundingBox())!.x;
  expect(await x(1)).toBeGreaterThan((await x(0)) + 4);
});

test("AC210, AC211: a gap with a reason the app does not know, and an end that failed with its exit code", async ({ page }) => {
  await boot(page, world({ e1: record("kept", [entry(1, "gap", { why: "cosmic", count: 2 }), entry(2, "end", { outcome: "failed", exitCode: 1 })]) }));
  await openRecord(page);
  await expect(rows(page)).toHaveText(["Thiếu 2 mục, không rõ vì sao", "Kết thúc: hỏng · mã thoát 1"]);
});

test("AC212, AC222: every dialog says what was filtered and that it is no proof, and an unfenced run says it could have changed it", async ({ page }) => {
  await boot(
    page,
    world({ e1: record("kept", [said(1, "a")]), e2: record("none", [], { reason: "off" }), e3: record("incomplete") }, [
      exec("e1", 1, { fenced: false }),
      exec("e2", 2, { fenced: true }),
      exec("e3", 3),
    ]),
  );
  await openTask(page);
  for (const [run, unfenced] of [
    ["e1", true],
    ["e2", false],
    ["e3", false],
  ] as const) {
    await button(page, run).click();
    const noteText = page.getByTestId("run-record-note");
    await expect(noteText).toContainText(NOTE_PROOF);
    await expect(noteText).toContainText("***");
    await expect(noteText).toContainText(NOTE_LEFT_OUT);
    await expect(stateLine(page).or(rows(page).first()).or(none(page)).first()).toBeVisible();
    await expect(page.getByTestId("run-record-unfenced")).toHaveCount(unfenced ? 1 : 0);
    if (unfenced) await expect(page.getByTestId("run-record-unfenced")).toHaveText(UNFENCED_RUN);
    await page.keyboard.press("Escape");
    await expect(dlg(page)).toHaveCount(0);
  }
});

test("AC222: a record whose run cannot be read says nothing of the fence", async ({ page }) => {
  const detail = await openViecDetail(page, {
    viec: viecWorld({ runs: [viecRun("ex-h", 1, "headless")] }),
    records: { local: { runs: { "ex-h": record("kept", [said(1, "a")]) } } },
  });
  await detail.getByTestId("run-record-ex-h").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId("run-record-note")).toContainText(NOTE_PROOF);
  await expect(page.getByTestId("run-record-unfenced")).toHaveCount(0);
});

// ---- a going and a long record

test("AC213: a record of three pages shows every entry with no press, one read out at a time", async ({ page }) => {
  const entries = [1, 2, 3, 4, 5, 6].map((n) => said(n, `mục ${n}`));
  await boot(page, world({ e1: record("kept", entries, { page: 2 }) }), { clock: true });
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 600_000));
  await fault(page, { local: { host_transcript_get: { delayMs: 1000 } } });
  await button(page, "e1").click();
  await waitGets(page, 1);
  await page.clock.runFor(900);
  expect(await getCount(page)).toBe(1);
  await page.clock.runFor(200);
  await waitGets(page, 2);
  await page.clock.runFor(700);
  expect(await getCount(page)).toBe(2);
  await page.clock.runFor(400);
  await waitGets(page, 3);
  await page.clock.runFor(1100);
  await expect(rows(page)).toHaveText([1, 2, 3, 4, 5, 6].map((n) => `mục ${n}`));
  expect((await gets(page)).map((a) => a.after ?? 0)).toEqual([0, 2, 4]);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(3);
});

test("AC214: while the record goes it is read every 3 s after the last entry, past the end of the run, until the state changes", async ({ page }) => {
  // the run itself has ended (`succeeded`): the record is still `going`
  await boot(page, world({ e1: record("going", [said(1, "một")]) }), { clock: true });
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 600_000));
  await button(page, "e1").click();
  await expect(rows(page)).toHaveText(["một"]);
  await expect(stateLine(page)).toHaveText("Đang ghi");
  const n = await getCount(page);
  await page.clock.runFor(2_500);
  expect(await getCount(page)).toBe(n);
  await say(page, "e1", said(2, "hai"));
  await page.clock.runFor(600);
  await expect(rows(page)).toHaveText(["một", "hai"]);
  expect((await gets(page)).at(-1)).toMatchObject({ execution: "e1", after: 1 });
  await tick(page);
  await waitGets(page, n + 2);
  expect((await gets(page)).at(-1)).toMatchObject({ after: 2 });

  await putRun(page, "e1", record("kept", [said(1, "một"), said(2, "hai"), said(3, "ba")]));
  await tick(page);
  await expect(rows(page)).toHaveText(["một", "hai", "ba"]);
  await expect(stateLine(page)).toHaveCount(0);
  const done = await getCount(page);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(done);
});

test("AC214: a going record is not read while the window is hidden, is read at once when shown, and not after the dialog closes", async ({ page }) => {
  await boot(page, world({ e1: record("going", [said(1, "một")]) }), { clock: true });
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await page.clock.pauseAt(new Date(Date.parse(NOW) + 600_000));
  await button(page, "e1").click();
  await expect(rows(page)).toHaveCount(1);
  await hide(page, true);
  const n = await getCount(page);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(n);
  await hide(page, false);
  await waitGets(page, n + 1);
  await tick(page);
  await waitGets(page, n + 2);
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);
  const closed = await getCount(page);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(closed);
});

const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => said(from + i, `dòng số ${from + i}`));
const scrollBox = (page: Page) =>
  dlg(page).evaluate((el) => ({ top: el.scrollTop, rest: el.scrollHeight - el.scrollTop - el.clientHeight, over: el.scrollHeight > el.clientHeight }));

// the page hears of a scroll at its next frame: what comes next must come after that
const toTop = (page: Page) =>
  dlg(page).evaluate(
    (el) =>
      new Promise((done) => {
        el.addEventListener("scroll", done, { once: true });
        el.scrollTo({ top: 0 });
      }),
  );

test("AC215: the first read moves nothing; a new entry comes into view only for a reader at the end, else a button goes there", async ({ page }) => {
  await boot(page, world({ e1: record("going", many(1, 60), { page: 25 }) }), { clock: true });
  await openRecord(page);
  await expect(rows(page)).toHaveCount(60);
  expect(await scrollBox(page)).toMatchObject({ top: 0, over: true });
  await expect(newer(page)).toHaveCount(0);

  await say(page, "e1", said(61, "mới một"));
  await tick(page);
  await expect(rows(page)).toHaveCount(61);
  await expect(newer(page)).toHaveText("Có mục mới");
  expect((await scrollBox(page)).top).toBe(0);
  await newer(page).click();
  await expect.poll(async () => (await scrollBox(page)).rest).toBeLessThanOrEqual(1);
  await expect(newer(page)).toHaveCount(0);

  await say(page, "e1", said(62, "mới hai"));
  await tick(page);
  await expect(rows(page)).toHaveCount(62);
  await expect(rows(page).last()).toBeInViewport();
  await expect.poll(async () => (await scrollBox(page)).rest).toBeLessThanOrEqual(1);
  await expect(newer(page)).toHaveCount(0);

  // an entry that comes in the same frame as the press: the page has not heard of its own scroll yet
  await toTop(page);
  await say(page, "e1", said(63, "mới ba"));
  await tick(page);
  await expect(newer(page)).toBeVisible();
  await hide(page, true);
  // the press, the entry and the read it comes with (a page shown again reads at once), all in one task
  await page.evaluate(
    (e) => {
      (window as any).__fake.state.records.local.runs.e1.entries.push(e);
      document.querySelector<HTMLElement>('[data-testid="run-record-new"]')!.click();
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    said(64, "mới bốn"),
  );
  await expect(rows(page)).toHaveCount(64);
  await expect.poll(async () => (await scrollBox(page)).rest).toBeLessThanOrEqual(1);
  await expect(newer(page)).toHaveCount(0);

  // scrolling to the end takes the button away too
  await toTop(page);
  await say(page, "e1", said(65, "mới năm"));
  await tick(page);
  await expect(rows(page)).toHaveCount(65);
  expect((await scrollBox(page)).top).toBe(0);
  await expect(newer(page)).toBeVisible();
  await dlg(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(newer(page)).toHaveCount(0);
});

test("AC215, AC219: after Thử lại of a failed first read the pages leave the reader at the top and show no Có mục mới", async ({ page }) => {
  await boot(page, world({ e1: record("going", many(1, 60), { page: 25 }) }, [exec("e1", 1)], { error: { code: "internal", message: "database is locked" } }), {
    clock: true,
  });
  await openRecord(page);
  await expect(failed(page)).toContainText("database is locked");
  await setRecords(page, { error: undefined });
  await retry(page).click();
  await expect(rows(page)).toHaveCount(60);
  expect(await scrollBox(page)).toMatchObject({ top: 0, over: true });
  await expect(newer(page)).toHaveCount(0);
});

for (const [name, clear] of [
  ["the record is removed", (page: Page) => putRun(page, "e1", record("none", [], { reason: "removed" }))],
  ["the run is gone", (page: Page) => dropRun(page, "e1")],
] as const)
  test(`AC215, AC218: Có mục mới goes away when ${name}, also for a reader at the top`, async ({ page }) => {
    await boot(page, world({ e1: record("going", many(1, 60)) }), { clock: true });
    await openRecord(page);
    await expect(rows(page)).toHaveCount(60);
    await say(page, "e1", said(61, "mới"));
    await tick(page);
    await expect(newer(page)).toBeVisible();
    expect((await scrollBox(page)).top).toBe(0);
    await clear(page);
    await tick(page);
    await expect(rows(page)).toHaveCount(0);
    await expect(newer(page)).toHaveCount(0);
  });

test("4G.9 D4: 14,000 entries on three pages are all shown, no closed fold has a body, and a new entry adds one row and removes none", async ({ page }) => {
  test.setTimeout(120_000);
  const entries: unknown[] = [];
  for (let n = 1; n <= 14_000; n += 1) {
    if (n % 40 === 0) {
      entries.push(call(n - 0, `c${n}`, "Bash", `lệnh ${n}\n${PAST_THE_LINE}THÂN-${n}`));
      n += 1;
      entries.push(result(n, `c${n - 1}`, `ra ${n}\n${PAST_THE_LINE}THÂN-${n}`));
    } else entries.push(said(n, `dòng ${n}`));
  }
  const shown = entries.filter((e) => (e as { kind: string }).kind !== "result").length;
  await boot(page, world({ e1: record("going", entries, { page: 5_000 }) }), { clock: true });
  await openRecord(page);
  await expect(rows(page)).toHaveCount(shown, { timeout: 60_000 });
  expect((await gets(page)).slice(0, 3).map((a) => a.after ?? 0)).toEqual([0, 5_000, 10_000]);
  await expect(dlg(page).locator("pre")).toHaveCount(0);
  expect(await dlg(page).evaluate((el) => el.textContent!.includes("THÂN-"))).toBe(false);
  await dlg(page)
    .locator("ol")
    .evaluate((ol) => {
      const count = ((window as any).__moved = { added: 0, removed: 0 });
      new MutationObserver((all) => {
        for (const m of all) {
          count.added += m.addedNodes.length;
          count.removed += m.removedNodes.length;
        }
      }).observe(ol, { childList: true });
    });
  await say(page, "e1", said(14_002, "dòng mới nhất"));
  await tick(page);
  await expect(rows(page)).toHaveCount(shown + 1, { timeout: 30_000 });
  expect(await page.evaluate(() => (window as any).__moved)).toEqual({ added: 1, removed: 0 });
});

// ---- states and reasons

test("AC216, AC217: each state and a reason read as written, and a state the app does not know is not read again", async ({ page }) => {
  const states: [string, Record<string, unknown>][] = [
    ["going", record("going", [said(1, "a")])],
    ["incomplete", record("incomplete", [said(1, "a")])],
    ["kept", record("kept", [said(1, "a")])],
    ["empty", record("kept")],
    ["unread", record("none", [], { reason: "secrets_unread" })],
    ["odd-reason", record("none", [], { reason: "cosmic" })],
    ["odd-state", record("paused")],
  ];
  await boot(
    page,
    world(
      Object.fromEntries(states),
      states.map(([id], i) => exec(id, i + 1)),
    ),
    { clock: true },
  );
  await openTask(page);
  const open = async (id: string) => {
    await page.keyboard.press("Escape");
    await expect(dlg(page)).toHaveCount(0);
    await button(page, id).click();
    await expect(page.getByTestId("run-record-note")).toBeVisible();
  };
  await button(page, "going").click();
  await expect(stateLine(page)).toHaveText("Đang ghi");
  await open("incomplete");
  await expect(stateLine(page)).toHaveText("Bản ghi không đầy đủ: một phần không được ghi hoặc đã hỏng");
  await expect(rows(page)).toHaveCount(1);
  await open("kept");
  await expect(rows(page)).toHaveCount(1);
  await expect(stateLine(page)).toHaveCount(0);
  await expect(none(page)).toHaveCount(0);
  await open("empty");
  await expect(none(page)).toHaveText("Chưa có gì được ghi");
  await open("unread");
  await expect(none(page)).toHaveText(
    'Host không đọc được kho khóa nên không lưu, để không ghi lộ khóa. Lần chạy này không lấy lại được. Cho các lần sau: xem "Nơi lưu token" trong Cài đặt › Agent, rồi khởi động lại host nếu vẫn vậy',
  );
  await open("odd-reason");
  await expect(none(page)).toHaveText("Không có bản ghi");
  await open("odd-state");
  await expect(stateLine(page)).toHaveText("Trạng thái app này chưa biết");
  const read = await getCount(page);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(read);
});

test("AC218: when a later read says there is no record, or no such run, what was shown is cleared", async ({ page }) => {
  await boot(page, world({ e1: record("going", [said(1, "sắp mất")]), e2: record("going", [said(1, "sắp mất")]) }, [exec("e1", 1), exec("e2", 2)]), {
    clock: true,
  });
  await openRecord(page, "e1");
  await expect(rows(page)).toHaveCount(1);
  await putRun(page, "e1", record("none", [], { reason: "removed" }));
  await tick(page);
  await expect(none(page)).toHaveText("Bản ghi đã bị xóa: quá 30 ngày, hết chỗ, đã tắt lưu, hoặc lần chạy quy trình đã bị xóa");
  await expect(rows(page)).toHaveCount(0);
  await expect(dlg(page)).not.toContainText("sắp mất");
  await page.keyboard.press("Escape");

  await button(page, "e2").click();
  await expect(rows(page)).toHaveCount(1);
  await dropRun(page, "e2");
  await tick(page);
  await expect(none(page)).toHaveText("Lần chạy này không còn");
  await expect(rows(page)).toHaveCount(0);
  await expect(failed(page)).toHaveCount(0);
  const read = await getCount(page);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(read);
});

test("AC219: an error on the second page keeps the first, nothing is read until Thử lại, which asks after the last entry", async ({ page }) => {
  await boot(page, world({ e1: record("kept", [said(1, "trang một"), said(2, "trang hai")], { page: 1 }) }), { clock: true });
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await fault(page, { local: { host_transcript_get: { delayMs: 1500 } } });
  await button(page, "e1").click();
  await waitGets(page, 1);
  await page.clock.runFor(1600);
  await waitGets(page, 2);
  await setRecords(page, { error: { code: "internal", message: "database is locked" } });
  await page.clock.runFor(1600);
  await expect(failed(page)).toContainText("database is locked");
  await expect(rows(page)).toHaveText(["trang một"]);
  await expect(page.getByText("[object Object]")).toHaveCount(0);
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(2);
  await setRecords(page, { error: undefined });
  await fault(page, {});
  await retry(page).click();
  await expect(rows(page)).toHaveText(["trang một", "trang hai"]);
  expect((await gets(page)).at(-1)).toMatchObject({ after: 1 });
  await expect(failed(page)).toHaveCount(0);
});

test("AC219: a host that has not accepted this Desktop keeps the button and shows its words once", async ({ page }) => {
  await boot(page, world({}, [exec("e1", 1)], { error: { code: "forbidden", message: "host chưa nhận máy này" } }));
  await openRecord(page);
  await expect(failed(page)).toContainText("host chưa nhận máy này");
  await expect(dlg(page).getByText("host chưa nhận máy này")).toHaveCount(1);
  await expect(rows(page)).toHaveCount(0);
});

// ---- text is data

const HTML = '<img src=x onerror="window.__ran=1">';
const HOSTILE = `${HTML} [bấm vào](http://vi-du.invalid/a) http://vi-du.invalid/b \u001b[31mđỏ\u001b[0m \u202egnp.exe $(rm -rf /)`;
const AS_SHOWN = [HTML, "[bấm vào](http://vi-du.invalid/a)", "http://vi-du.invalid/b", "⟨U+001B⟩[31mđỏ⟨U+001B⟩[0m", "⟨U+202E⟩gnp.exe", "$(rm -rf /)"];

test("AC220: markup, links, addresses, colour sequences and direction characters of a record show as written, and make nothing", async ({ page }) => {
  const entries = [
    said(1, HOSTILE, { sub: HOSTILE }),
    call(2, "c1", HOSTILE, HOSTILE),
    result(3, "c1", HOSTILE, { left: 10, tail: HOSTILE }),
    entry(4, "denied", { tool: HOSTILE }),
    entry(5, "end", { outcome: HOSTILE, exitCode: 0 }),
  ];
  await boot(page, { ...world({ e1: record("kept", entries) }), hostTasks: [task("tk-1", "Tiêu đề \u202e<b>đậm</b>")] });
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  const before = await page.evaluate(() => Object.keys(window));
  await button(page, "e1").click();
  await expect(rows(page)).toHaveCount(4);
  await folds(rows(page).nth(1)).nth(0).click();
  await folds(rows(page).nth(1)).nth(1).click();
  for (const shown of AS_SHOWN) {
    for (const i of [0, 1, 2, 3]) await expect(rows(page).nth(i), `row ${i}`).toContainText(shown);
    await expect(rows(page).nth(1).locator("pre").first()).toContainText(shown);
    await expect(rows(page).nth(1).locator("pre").last()).toContainText(shown);
  }
  await expect(dlg(page).getByRole("heading")).toContainText("⟨U+202E⟩<b>đậm</b>");
  await expect(dlg(page).locator("a, img, iframe, b")).toHaveCount(0);
  const html = await dlg(page).evaluate((el) => el.outerHTML);
  expect(/[\u001b\u202e]/.test(html), "no raw control or direction character, in text or attribute").toBe(false);
  expect(
    await dlg(page).evaluate((el) => [...el.querySelectorAll("*")].flatMap((x) => [...x.attributes].map((a) => a.value)).filter((v) => v.includes("vi-du"))),
  ).toEqual([]);
  expect(await page.evaluate(() => (window as any).__ran)).toBeUndefined();
  expect(await page.evaluate(() => Object.keys(window))).toEqual(before);
});

test("AC220: a refusal that holds a control character and a tag shows as text with a visible code, in the dialog and in the row of the switch", async ({
  page,
}) => {
  const message = "từ chối \u001b[31m<b>đậm</b>\u202e";
  const shown = "từ chối ⟨U+001B⟩[31m<b>đậm</b>⟨U+202E⟩";
  await boot(page, world({}, [exec("e1", 1)], { error: { code: "forbidden", message } }));
  await openRecord(page);
  await expect(failed(page)).toContainText(shown);
  await expect(failed(page).locator("b")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openCard(page);
  await expect(keepError(page)).toContainText(shown);
  await expect(keepError(page).locator("b")).toHaveCount(0);
});

// ---- the switch

test("AC223: the card shows the picked host's setting as answered, read when it opens and when the host changes", async ({ page }) => {
  await boot(page, { hosts: [H1], records: { local: {}, h1: { keep: false } }, hostFault: { local: { sandbox_get: { error: "không đọc được hàng rào" } } } });
  expect(await keepCount(page)).toBe(0);
  const settings = await openCard(page);
  await expect(settings.getByText("Lưu bản ghi lần chạy", { exact: true })).toBeVisible();
  await expect(settings.getByText(KEPT_WHAT)).toBeVisible();
  await expect(keep(page)).toBeChecked();
  await expect(keep(page)).toBeEnabled();
  expect((await keeps(page)).every((a) => (a.hostId ?? "local") === "local" && a.keep === undefined)).toBe(true);
  await pickMachine(page, "build-01");
  await expect(keep(page)).not.toBeChecked();
  expect((await keeps(page)).at(-1)).toMatchObject({ hostId: "h1" });
  expect(await writes(page)).toEqual([]);
});

test("AC227: before the first answer the row has no switch, only Đang đọc…", async ({ page }) => {
  await boot(page, { records: { local: {} } });
  await fault(page, { local: { host_transcript_keep: { never: true } } });
  const settings = await openCard(page);
  await expect(settings.getByText("Lưu bản ghi lần chạy", { exact: true })).toBeVisible();
  await expect.poll(() => keepCount(page)).toBeGreaterThan(0);
  await expect(settings.getByText("Đang đọc…").first()).toBeVisible();
  await expect(keep(page)).toHaveCount(0);
  await expect(again(page)).toHaveCount(0);
});

test("4G.9: opening Task, Quy trình, the Việc page, the card and the notice sends host_transcript_keep with no keep key", async ({ page }) => {
  await boot(page, { ...world({}), hostWorkflows: true, wfWorkflows: [], wfRuns: [workflowRun("tk-1")] }, { told: false });
  await expect(notice(page)).toBeVisible();
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  await page.getByTestId("run-wr-1").click();
  await expect(button(page, "tk-1")).toBeVisible();
  await openCard(page);
  await expect(keep(page)).toBeChecked();
  const sent = await keepKeys(page);
  expect(sent.length).toBeGreaterThanOrEqual(4);
  for (const names of sent) expect(names).not.toContain("keep");
});

test("4G.9: opening the Việc page's detail sends host_transcript_keep with no keep key", async ({ page }) => {
  const detail = await openViecDetail(page, { viec: viecWorld({ runs: [viecRun("ex-h", 1, "headless")] }), records: { local: {} } });
  await expect(detail.getByTestId("run-record-ex-h")).toBeVisible();
  const sent = await keepKeys(page);
  expect(sent.length).toBeGreaterThan(0);
  for (const names of sent) expect(names).not.toContain("keep");
});

test("AC224: a host that does not fence says a run could read, change and remove every record; a fenced one says nothing", async ({ page }) => {
  await boot(page, { hosts: [H1], records: { local: {}, h1: {} }, sandbox: { missing: "windows" } });
  await openCard(page);
  await expect(page.getByTestId("record-keep-open")).toHaveText(UNFENCED_HOST);
  await setFake(page, { sandbox: undefined } as unknown as Fake);
  await pickMachine(page, "build-01");
  await expect(keep(page)).toBeEnabled();
  await expect(page.getByTestId("record-keep-open")).toHaveCount(0);
});

test("AC225: turning records off asks first; Enter, Esc and Không send nothing; confirmed, one keep false goes and the switch waits", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { clock: true });
  await openCard(page);
  await expect(keep(page)).toBeChecked();
  for (const answer of ["Enter", "Escape", "Không"]) {
    await keep(page).click();
    await expect(question(page)).toContainText(ASK);
    if (answer === "Không") await question(page).getByRole("button", { name: "Không", exact: true }).click();
    else await page.keyboard.press(answer);
    await expect(question(page)).toHaveCount(0);
    await expect(keep(page)).toBeChecked();
  }
  expect(await writes(page)).toEqual([]);
  await freeze(page);
  await fault(page, { local: { host_transcript_keep: { delayMs: 1500 } } });
  await turnOff(page);
  await expect(keep(page)).toBeDisabled();
  await expect(keep(page)).toBeChecked();
  await page.clock.runFor(1_600);
  await expect(keep(page)).not.toBeChecked();
  await expect(keep(page)).toBeEnabled();
  expect((await writes(page)).map((a) => [a.hostId ?? "local", a.keep])).toEqual([["local", false]]);
});

test("AC226: an off answered with left does not claim all are gone, one without does, and Xóa lại sends keep false with no question", async ({ page }) => {
  await boot(page, { records: { local: { left: 3 } } });
  await openCard(page);
  await expect(keepSaid(page)).toHaveCount(0);
  await expect(again(page)).toHaveCount(0);
  await turnOff(page);
  await expect(keepSaid(page)).toHaveText("Đã tắt, nhưng chưa chắc mọi bản ghi đã bị xóa.");
  await setRecords(page, { left: undefined });
  await again(page).click();
  await expect(keepSaid(page)).toHaveText("Đã tắt và xóa các bản ghi.");
  await expect(question(page)).toHaveCount(0);
  await expect(keep(page)).not.toBeChecked();
  await expect(again(page)).toHaveText("Xóa lại");
  expect((await writes(page)).map((a) => a.keep)).toEqual([false, false]);
});

test("AC227: turning on asks nothing, and a refused save shows the host's words and the setting the host then answers", async ({ page }) => {
  await boot(page, { records: { local: { keep: false } } }, { clock: true });
  await openCard(page);
  await expect(keep(page)).toBeEnabled();
  await expect(keep(page)).not.toBeChecked();
  await keep(page).click();
  await expect(keep(page)).toBeChecked();
  await expect(question(page)).toHaveCount(0);
  expect((await writes(page)).map((a) => a.keep)).toEqual([true]);

  // the save is refused, but the host did turn off: the read after it says so
  await freeze(page);
  await fault(page, { local: { host_transcript_keep: { delayMs: 800, error: { code: "internal", message: "database is locked" } } } });
  await turnOff(page);
  await expect.poll(async () => (await writes(page)).length).toBe(2);
  await fault(page, {});
  await setRecords(page, { keep: false });
  await page.clock.runFor(900);
  await expect(keepError(page)).toHaveText("database is locked");
  await expect(keep(page)).not.toBeChecked();
  await expect(keepSaid(page)).toHaveCount(0);
  await expect(page.getByText("[object Object]")).toHaveCount(0);
});

test("AC227: a save that is never answered leaves the switch as last answered and says nothing was removed", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { clock: true });
  await openCard(page);
  await expect(keep(page)).toBeChecked();
  await fault(page, { local: { host_transcript_keep: { never: true } } });
  await turnOff(page);
  await page.clock.runFor(60_000);
  await expect(keep(page)).toBeChecked();
  await expect(keep(page)).toBeDisabled();
  await expect(keepSaid(page)).toHaveCount(0);
});

test("AC227: a first read that fails shows the host's words and Thử lại, with no switch; Thử lại only reads", async ({ page }) => {
  await boot(page, { records: { local: { error: { code: "internal", message: "database is locked" } } } });
  await openCard(page);
  await expect(keepError(page)).toContainText("database is locked");
  await expect(keep(page)).toHaveCount(0);
  await expect(again(page)).toHaveCount(0);
  const read = await keepCount(page);
  await setRecords(page, { error: undefined, keep: false });
  await cardRetry(page).click();
  await expect(keep(page)).not.toBeChecked();
  await expect(keepError(page)).toHaveCount(0);
  expect(await keepCount(page)).toBeGreaterThan(read);
  expect(await writes(page)).toEqual([]);
});

// ---- versions, hosts, words

test("AC228: a host without records has no Bản ghi button, is sent no read, and its row says to get the new host", async ({ page }) => {
  await boot(page, {
    hostTasks: [task("tk-1", TITLE)],
    executions: { "local/tk-1": [exec("e1", 1)] },
    plans: { local: [plan([{ key: "a", title: "Đọc mã", task: "tk-s" }])] },
  });
  await openTask(page);
  await expect(view(page).getByTestId("task-exec-1")).toBeVisible();
  await expect(view(page).getByTestId("plan-step-a")).toBeVisible();
  await expect.poll(() => keepCount(page)).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: /^Bản ghi/ })).toHaveCount(0);
  await openCard(page);
  await expect(page.getByRole("region", { name: "Cài đặt" }).getByText(OLD_HOST)).toBeVisible();
  await expect(keep(page)).toBeDisabled();
  expect(await gets(page)).toEqual([]);
  expect(await writes(page)).toEqual([]);
});

test("IKE-476: a Task whose run lost its sign-in says so in ikeTerm's words, any other failure as it came", async ({ page }) => {
  const failed = (failure: string) => ({ state: "failed", outcome: "failed", failure });
  await boot(page, {
    hostTasks: [task("tk-1", TITLE)],
    executions: { "local/tk-1": [exec("e2", 2, failed("claude: the sign-in has ended")), exec("e1", 1, failed("exit 1 | tee"))] },
  });
  await openTask(page);
  const lost = view(page).getByTestId("task-exec-2");
  await expect(lost).toContainText("Claude đã hết phiên đăng nhập. Đăng nhập lại rồi chạy lại.");
  await expect(lost).not.toContainText("the sign-in has ended");
  await expect(view(page).getByTestId("task-exec-1")).toContainText("exit 1 | tee");
});

const REMOTE_WORLD = {
  hosts: [H1],
  hostTasks: [],
  remote: { h1: { workflows: [], runs: [], gates: [], tasks: [task("tk-1", "Trên máy build")] } },
  executions: { "h1/tk-1": [exec("r1", 1)] },
  records: { local: {}, h1: { runs: { r1: record("going", [said(1, "từ máy build")]) } } },
};
async function openRemoteRecord(page: Page) {
  await agentsTab(page, "Task");
  await page.getByRole("combobox", { name: "Host" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await view(page).getByTestId("task-tk-1").click();
  await button(page, "r1").click();
  await expect(rows(page)).toHaveText(["từ máy build"]);
}

test("AC229: Task sends the remote host's id, and a host that drops under an open record is not connected again by itself", async ({ page }) => {
  await boot(page, REMOTE_WORLD, { clock: true });
  await openRemoteRecord(page);
  await expect(dlg(page)).toContainText("Lần 1 · build-01");
  expect((await gets(page)).every((a) => a.hostId === "h1")).toBe(true);
  expect((await keeps(page)).some((a) => a.hostId === "h1")).toBe(true);

  await setFake(page, { hostConn: { h1: { state: "lost" } } } as unknown as Fake);
  const read = await getCount(page);
  await tick(page);
  await expect(failed(page)).toContainText("build-01: chưa nối");
  await page.clock.runFor(30_000);
  expect(await getCount(page)).toBe(read);
  await expect(rows(page)).toHaveText(["từ máy build"]);
  // the press may connect
  await retry(page).click();
  await waitGets(page, read + 1);
  expect((await gets(page)).at(-1)).toMatchObject({ hostId: "h1", after: 1 });
});

test("AC229: Quy trình sends the remote host's id", async ({ page }) => {
  await boot(page, {
    hosts: [H1],
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    remote: { h1: { workflows: [], runs: [workflowRun("tk-s")], gates: [], tasks: [task("tk-s", "Bước trên máy build")] } },
    executions: { "h1/tk-s": [exec("s1", 1)] },
    records: { local: {}, h1: { runs: { s1: record("kept", [said(1, "từ máy build")]) } } },
  });
  await agentsTab(page, "Quy trình");
  await page.getByTestId("run-h1/wr-1").click();
  await page.getByTestId("run-record-tk-s").click();
  await expect(rows(page)).toHaveText(["từ máy build"]);
  expect((await gets(page)).map((a) => a.hostId)).toEqual(["h1"]);
});

test("AC229: the card sends the picked host's id, says why one is not connected, and an answer for the host left behind reaches no other row", async ({
  page,
}) => {
  await boot(
    page,
    {
      hosts: [H1, { id: "h2", name: "build-02", destination: "me@build-02" }],
      records: { local: {}, h1: {}, h2: { error: { code: "no_host", message: "build-02: chưa nối" } } },
    },
    { clock: true },
  );
  await openCard(page);
  await pickMachine(page, "build-02");
  await expect(keepError(page)).toContainText("build-02: chưa nối");
  await pickMachine(page, "build-01");
  await expect(keep(page)).toBeChecked();
  await freeze(page);
  await fault(page, { h1: { host_transcript_keep: { delayMs: 1500 } } });
  await keep(page).click();
  await expect(question(page)).toContainText("trên build-01?");
  await question(page).getByRole("button", { name: "Tắt và xóa" }).click();
  await expect(keep(page)).toBeDisabled();
  expect((await writes(page)).at(-1)).toMatchObject({ hostId: "h1", keep: false });
  await pickMachine(page, "Máy này");
  await expect(keep(page)).toBeChecked();
  expect(await page.evaluate(() => (window as any).__fake.state.records.h1.keep), "build-01 has not answered yet").toBeUndefined();
  await page.clock.runFor(1_600);
  // the delayed answer of build-01 has come when the mock holds it off
  await expect.poll(() => page.evaluate(() => (window as any).__fake.state.records.h1.keep)).toBe(false);
  await expect(keep(page)).toBeChecked();
  await expect(keepSaid(page)).toHaveCount(0);
});

test("AC229: the Việc page reads this machine", async ({ page }) => {
  const detail = await openViecDetail(page, {
    hosts: [H1],
    viec: viecWorld({ runs: [viecRun("ex-h", 1, "headless")] }),
    records: { local: { runs: { "ex-h": record("kept", [said(1, "a")]) } }, h1: {} },
  });
  await detail.getByTestId("run-record-ex-h").click();
  await expect(rows(page)).toHaveCount(1);
  for (const a of [...(await gets(page)), ...(await keeps(page))]) expect(a.hostId ?? "local").toBe("local");
});

test("AC230: the first time this machine keeps records one notice says so, takes no focus, and Đã hiểu ends it for good", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { told: false });
  await expect(notice(page)).toContainText(NOTICE);
  await expect(notice(page)).toContainText("Cài đặt › Agent › Lưu bản ghi lần chạy");
  await expect(notice(page)).toHaveAttribute("role", "status");
  await expect(notice(page).getByRole("button")).toHaveText(["Mở Cài đặt", "Đã hiểu"]);
  expect(await notice(page).evaluate((el) => el.contains(document.activeElement))).toBe(false);
  // closing the app without a press: it shows again
  await page.reload();
  await expect(notice(page)).toBeVisible();
  await notice(page).getByRole("button", { name: "Đã hiểu" }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.reload();
  await openCard(page);
  await expect(keep(page)).toBeEnabled();
  await expect(notice(page)).toHaveCount(0);
});

test("AC230: under an open dialog the notice offers no Mở Cài đặt, and offers it again once the dialog is closed", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { told: false });
  // not by role: a modal dialog hides the rest of the page from it
  const buttons = notice(page).locator("button");
  await expect(buttons).toHaveText(["Mở Cài đặt", "Đã hiểu"]);
  await page.getByRole("button", { name: "Nhảy tới tab, phiên…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(buttons).toHaveText(["Đã hiểu"], { timeout: 2000 });
  await expect(notice(page)).toContainText("Cài đặt › Agent › Lưu bản ghi lần chạy");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(buttons).toHaveText(["Mở Cài đặt", "Đã hiểu"]);
  expect(await toldFlag(page)).toBeNull();
});

test("AC230: Mở Cài đặt opens Settings at Agent and the notice does not come back", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { told: false });
  await notice(page).getByRole("button", { name: "Mở Cài đặt" }).click();
  await expect(keep(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  expect(await toldFlag(page)).not.toBeNull();
});

for (const [name, fake] of [
  ["whose host is too old", { records: { local: {} }, hostOld: true }],
  ["whose host has no records", {}],
  ["whose host refuses this Desktop", { records: { local: { error: { code: "forbidden", message: "host chưa nhận máy này" } } } }],
] as const)
  test(`AC230: a machine ${name} shows no notice and remembers nothing`, async ({ page }) => {
    await boot(page, fake, { told: false });
    await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(0);
    // the card's own read anchors the absence: the notice's read, had there been one, was answered before it
    await openCard(page);
    await expect(keep(page).or(keepError(page)).first()).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    expect(await toldFlag(page)).toBeNull();
  });

test("AC230: a refused read is not asked again by a focus", async ({ page }) => {
  await boot(page, { records: { local: { error: { code: "internal", message: "chưa đọc được" } } } }, { told: false });
  await expect.poll(() => keepCount(page)).toBe(1);
  await setRecords(page, { error: undefined });
  const status = (await callsTo(page, "host_status")).length;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(status);
  expect(await keepCount(page)).toBe(1);
  await expect(notice(page)).toHaveCount(0);
});

test("AC230: a host down at start shows the notice once it is recovered", async ({ page }) => {
  await boot(page, { records: { local: {} }, hostDown: "no data folder or executable" }, { told: false });
  const banner = page.getByTestId("host-lost-banner");
  await expect(banner).toBeVisible({ timeout: 8_000 });
  await expect(notice(page)).toHaveCount(0);
  expect(await keepCount(page)).toBe(0);
  await setFake(page, { hostDown: null } as unknown as Fake);
  await banner.getByRole("button", { name: "Thử lại" }).click();
  await expect(notice(page)).toBeVisible();
});

test("AC230: with the switch off there is no notice, and turning it on in the card counts as told", async ({ page }) => {
  await boot(page, { records: { local: { keep: false } } }, { told: false });
  await expect.poll(() => keepCount(page)).toBe(1);
  await openCard(page);
  await expect(keep(page)).toBeEnabled();
  await expect(notice(page)).toHaveCount(0);
  expect(await toldFlag(page)).toBeNull();
  await keep(page).click();
  await expect(keep(page)).toBeChecked();
  expect(await toldFlag(page)).not.toBeNull();
  await expect(notice(page)).toHaveCount(0);
});

test("AC230: opening Settings before the notice has shown does not use it up", async ({ page }) => {
  await installTauri(page, { records: { local: {} }, holdHost: true } as unknown as Fake);
  await page.goto("/");
  await openCard(page);
  await expect(keep(page)).toBeChecked();
  await expect(notice(page)).toHaveCount(0);
  expect(await toldFlag(page)).toBeNull();
  await releaseHost(page);
  await expect(notice(page)).toBeVisible();
});

test("AC230: turning records off before the notice has shown counts as told", async ({ page }) => {
  await installTauri(page, { records: { local: {} }, holdHost: true } as unknown as Fake);
  await page.goto("/");
  await openCard(page);
  await turnOff(page);
  await expect(keep(page)).not.toBeChecked();
  expect(await toldFlag(page)).not.toBeNull();
  await releaseHost(page);
  await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(0);
  await expect(notice(page)).toHaveCount(0);
});

test("AC230: a notice on screen goes when the owner turns records off in the card", async ({ page }) => {
  await boot(page, { records: { local: {} } }, { told: false });
  await expect(notice(page)).toBeVisible();
  await openCard(page);
  await expect(notice(page)).toBeVisible();
  await turnOff(page);
  await expect(keep(page)).not.toBeChecked();
  await expect(notice(page)).toHaveCount(0);
});

// The app looks at the flag after the answer twice, in the answer and again as it draws the card. Either one is enough to keep the card away,
// so this test shows that the flag is looked at after the answer, not which of the two looks does it.
test("AC230: an answer that comes after the owner was told shows no card", async ({ page }) => {
  await boot(page, { records: { local: {} }, hostFault: { local: { host_transcript_keep: { delayMs: 60_000 } } } }, { told: false, clock: true });
  await expect.poll(() => keepCount(page)).toBe(1);
  await page.evaluate(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await page.clock.runFor(61_000);
  await expect.poll(() => keepCount(page)).toBe(1);
  await expect(notice(page)).toHaveCount(0);
});

/** Presses Tab until `target` has the focus: it is reached by the keyboard alone. */
async function tabTo(page: Page, target: Locator, presses = 150) {
  for (let i = 0; i < presses; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("AC231: the button and a fold are reached and pressed by keyboard, and closing returns the focus to the button", async ({ page }) => {
  await boot(page, world({ e1: record("kept", [call(1, "c1", "Bash", "npm test\nhàng hai")]) }));
  await openTask(page);
  await expect(button(page, "e1")).toBeVisible();
  await tabTo(page, button(page, "e1"));
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(1);
  const fold = folds(rows(page)).first();
  await tabTo(page, fold, 20);
  await page.keyboard.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(rows(page)).toContainText(["hàng hai"]);
  await page.keyboard.press("Space");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);
  await expect(button(page, "e1")).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo(page, dlg(page).getByRole("button", { name: "Đóng" }).last(), 20);
  await page.keyboard.press("Enter");
  await expect(dlg(page)).toHaveCount(0);
  await expect(button(page, "e1")).toBeFocused();
});

test("AC231: the switch and the question are reached and pressed by keyboard, and the focus comes back to the switch", async ({ page }) => {
  await boot(page, { records: { local: {} } });
  await openCard(page);
  await expect(keep(page)).toBeEnabled();
  await tabTo(page, keep(page));
  await page.keyboard.press("Space");
  await expect(question(page)).toBeVisible();
  await tabTo(page, question(page).getByRole("button", { name: "Tắt và xóa" }), 10);
  await page.keyboard.press("Enter");
  await expect(keep(page)).not.toBeChecked();
  await expect(keep(page)).toBeFocused();
});

test("AC232: in English every new text is English, the record's own text is not translated", async ({ page }) => {
  await boot(
    page,
    world({ e1: record("incomplete", [said(1, "Đã sửa xong phần đăng nhập"), entry(2, "end", { outcome: "failed", exitCode: 1 })]) }, [
      exec("e1", 1, { fenced: false }),
    ]),
    {
      lang: "en",
    },
  );
  await openTask(page, "en");
  await expect(button(page, "e1")).toHaveText("Record");
  await button(page, "e1").click();
  await expect(dlg(page).getByRole("heading")).toHaveText(`Record · ${TITLE}`);
  await expect(dlg(page)).toContainText("Run 1 · This machine");
  await expect(stateLine(page)).toHaveText("Incomplete record: a part was not written or is damaged");
  await expect(page.getByTestId("run-record-note")).toContainText("The record is what the host received from the agent. It is not proof.");
  await expect(page.getByTestId("run-record-note")).toContainText(
    "is where the filter removed something. The prompt and the agent's thinking are not in the record.",
  );
  await expect(page.getByTestId("run-record-unfenced")).toHaveText("This run had no fence: it may have changed or removed the record.");
  await expect(rows(page).nth(0)).toHaveText("Đã sửa xong phần đăng nhập");
  await expect(rows(page).nth(1)).toHaveText("Ended: failed · exit code 1");
  await page.keyboard.press("Escape");
  const settings = await openCard(page, "en");
  await expect(settings.getByText("Keep records of runs", { exact: true })).toBeVisible();
  await expect(
    settings.getByText(
      "When on, the agent's words, tool commands and results are kept on this host, at most 30 days and 200 MiB. Secrets that ikeTerm knows or recognises are filtered out; source code is not.",
    ),
  ).toBeVisible();
  await expect(page.getByText("[object Object]")).toHaveCount(0);
});

// ---- IKE-389: every record of a fix loop opens from Quy trình (4H.2, AC244 to AC248)

const STEPS = [
  { key: "a", id: "st-a", role: "dev", name: "Developer" },
  { key: "b", id: "st-b", role: "qa", name: "QA / QC Engineer" },
];
/**
 * The stage "build" in fix round `round` (from 0): its steps are the Tasks `tk-a{round}` and `tk-b{round}`; `loopTasks` holds the steps of the
 * rounds before and the fixer (`tk-f{n}`) of each, and with `fixing` the fixer of this round, in the order the host made them.
 */
const loopRun = (round: number, fixing = false) => {
  const fixer = (r: number) => ({ step: ".fix", round: r, task: `tk-f${r}` });
  const before = Array.from({ length: round }, (_, r) => [...STEPS.map((s) => ({ step: s.id, round: r, task: `tk-${s.key}${r}` })), fixer(r)]).flat();
  const loopTasks = fixing ? [...before, fixer(round)] : before;
  return {
    ...workflowRun(""),
    stages: [
      {
        id: "build",
        name: "Build",
        state: "running",
        round,
        manual: false,
        steps: STEPS.map((s) => ({ id: s.id, role: s.role, state: "running", task: `tk-${s.key}${round}` })),
        ...(loopTasks.length ? { loopTasks } : {}),
      },
    ],
  };
};
const LOOP_TASKS = ["a", "b", "f"].flatMap((k) => [0, 1, 2, 3].map((r) => `tk-${k}${r}`));
/** Each loop Task with one run without a terminal, `x-{task}`, whose record says whose it is. */
const loopWorld = (run: unknown, more: Record<string, unknown> = {}) => ({
  hostWorkflows: true,
  wfWorkflows: [],
  wfRuns: [run],
  hostTasks: LOOP_TASKS.map((id) => task(id, `Việc ${id}`)),
  executions: Object.fromEntries(LOOP_TASKS.map((id) => [`local/${id}`, [exec(`x-${id}`, 1)]])),
  records: { local: { runs: Object.fromEntries(LOOP_TASKS.map((id) => [`x-${id}`, record("kept", [said(1, `lời của ${id}`)])])) } },
  ...more,
});

const stageBox = (page: Page) => page.getByTestId("run-stage-build");
/** The Tasks that have a button on screen in the stage, top to bottom. */
const onScreen = (page: Page) =>
  stageBox(page)
    .locator('[data-testid^="run-record-"]:visible')
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice("run-record-".length)));
const fold = (page: Page, count: number) => stageBox(page).getByRole("button", { name: `Các vòng trước (${count})` });
const loopRow = (page: Page, id: string) => button(page, id).locator("..");
async function openLoop(page: Page, fake: Record<string, unknown>, lang: "vi" | "en" = "vi") {
  await boot(page, fake, { lang });
  await agentsTab(page, "Quy trình", lang);
  await page.getByTestId("run-wr-1").click();
  await expect(stageBox(page)).toBeVisible();
}
const hostRuns = async (page: Page, run: unknown) => {
  await setFake(page, { wfRuns: [run] } as unknown as Fake);
  await emit(page, "task-event", { kind: "wfrun.stage", task: {}, execution: null, run });
};
const closeRecord = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);
};

test("AC244: while the fixer of a stage works, its row is under the steps and outside the fold, and Bản ghi opens the fixer's record", async ({ page }) => {
  await openLoop(page, loopWorld(loopRun(2, true)));
  await expect(button(page, "tk-f2")).toHaveText("Bản ghi");
  expect(await onScreen(page)).toEqual(["tk-a2", "tk-b2", "tk-f2"]);
  await expect(loopRow(page, "tk-f2")).toContainText("Người sửa");
  await expect(loopRow(page, "tk-f2")).toContainText("Vòng sửa 3");
  await expect(button(page, "tk-f2")).toHaveAccessibleName(/Người sửa/);
  await button(page, "tk-f2").click();
  await expect(rows(page)).toHaveText(["lời của tk-f2"]);
  expect((await gets(page)).map((a) => a.execution)).toEqual(["x-tk-f2"]);
});

test("AC245: the rounds before are in a closed fold, each row names the Role or Người sửa and its round and opens its own Task, and nothing is read before a press", async ({
  page,
}) => {
  await openLoop(page, loopWorld(loopRun(2)));
  await expect(fold(page, 6)).toHaveAttribute("aria-expanded", "false");
  expect(await onScreen(page)).toEqual(["tk-a2", "tk-b2"]);
  await fold(page, 6).click();
  await expect(fold(page, 6)).toHaveAttribute("aria-expanded", "true");
  const before = [
    ["tk-a0", "Developer", "Lần đầu"],
    ["tk-b0", "QA / QC Engineer", "Lần đầu"],
    ["tk-f0", "Người sửa", "Vòng sửa 1"],
    ["tk-a1", "Developer", "Vòng sửa 1"],
    ["tk-b1", "QA / QC Engineer", "Vòng sửa 1"],
    ["tk-f1", "Người sửa", "Vòng sửa 2"],
  ];
  await expect.poll(() => onScreen(page)).toEqual(["tk-a2", "tk-b2", ...before.map(([id]) => id)]);
  for (const [id, who, when] of before) {
    await expect(loopRow(page, id)).toContainText(who);
    await expect(loopRow(page, id)).toContainText(when);
  }
  // nothing of any of these Tasks was read to draw the rows
  expect(await gets(page)).toEqual([]);
  expect((await args(page, "task_get")).filter((a) => LOOP_TASKS.includes(a.id))).toEqual([]);
  for (const [id] of before) {
    await button(page, id).click();
    await expect(rows(page)).toHaveText([`lời của ${id}`]);
    await closeRecord(page);
  }
  expect((await gets(page)).map((a) => a.execution)).toEqual(before.map(([id]) => `x-${id}`));
});

test("AC246: the dialog of a fix loop row offers Lần {n} for a Task with two runs without a terminal, and says when it has none", async ({ page }) => {
  const world = loopWorld(loopRun(1));
  world.executions["local/tk-f0"] = [exec("x-tk-f0", 1), exec("x2-tk-f0", 2)];
  world.executions["local/tk-a0"] = [exec("t-tk-a0", 1, { mode: "terminal" })];
  (world.records.local.runs as Record<string, unknown>)["x2-tk-f0"] = record("kept", [said(1, "lời của lần hai")]);
  await openLoop(page, world);
  await fold(page, 3).click();
  await button(page, "tk-f0").click();
  await expect(page.getByTestId("run-record-pick")).toBeVisible();
  await expect(rows(page)).toHaveText(["lời của lần hai"]);
  await page.getByTestId("run-record-pick").getByRole("combobox").click();
  await page.getByRole("option", { name: "Lần 1" }).click();
  await expect(rows(page)).toHaveText(["lời của tk-f0"]);
  // the list takes its own Escape until it has gone
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await closeRecord(page);
  await button(page, "tk-a0").click();
  await expect(none(page)).toHaveText("Bước này chưa có lần chạy có bản ghi");
});

test("AC246: a fix loop row of a run on a remote host reads from that host", async ({ page }) => {
  await boot(page, {
    hosts: [H1],
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    remote: { h1: { workflows: [], runs: [loopRun(1)], gates: [], tasks: [task("tk-f0", "Người sửa trên máy build")] } },
    executions: { "h1/tk-f0": [exec("x-tk-f0", 1)] },
    records: { local: {}, h1: { runs: { "x-tk-f0": record("kept", [said(1, "từ máy build")]) } } },
  });
  await agentsTab(page, "Quy trình");
  await page.getByTestId("run-h1/wr-1").click();
  await fold(page, 3).click();
  await button(page, "tk-f0").click();
  await expect(rows(page)).toHaveText(["từ máy build"]);
  expect((await gets(page)).map((a) => a.hostId)).toEqual(["h1"]);
  expect((await args(page, "task_get")).filter((a) => a.id === "tk-f0").map((a) => a.hostId)).toEqual(["h1"]);
});

test("AC247: a round that begins changes neither a closed fold, nor an open one, nor the dialog open on a row, and closing gives the focus back", async ({
  page,
}) => {
  await openLoop(page, loopWorld(loopRun(1)));
  await hostRuns(page, loopRun(2));
  await expect(fold(page, 6)).toHaveAttribute("aria-expanded", "false");
  expect(await onScreen(page)).toEqual(["tk-a2", "tk-b2"]);

  await fold(page, 6).click();
  await button(page, "tk-f0").click();
  await expect(rows(page)).toHaveText(["lời của tk-f0"]);
  const heading = await dlg(page).getByRole("heading").textContent();
  const reads = await getCount(page);
  await hostRuns(page, loopRun(3));
  // the new round is on the page behind the dialog, and the fold is still open
  await expect(button(page, "tk-a3")).toHaveCount(1);
  await expect(button(page, "tk-f2")).toBeVisible();
  await expect(dlg(page).getByRole("heading")).toHaveText(heading!);
  await expect(rows(page)).toHaveText(["lời của tk-f0"]);
  expect(await getCount(page)).toBe(reads);
  await closeRecord(page);
  await expect(button(page, "tk-f0")).toBeFocused();
  await expect(stageBox(page).locator("button[aria-expanded='true']")).toHaveCount(1);
});

test("AC247: when the next round puts the working fixer's row into the fold, the open dialog stays, and closing it leaves the focus on the fold", async ({
  page,
}) => {
  await openLoop(page, loopWorld(loopRun(1, true)));
  await button(page, "tk-f1").click();
  await expect(rows(page)).toHaveText(["lời của tk-f1"]);
  await hostRuns(page, loopRun(2));
  await expect(button(page, "tk-a2")).toHaveCount(1);
  await expect(rows(page)).toHaveText(["lời của tk-f1"]);
  await expect(dlg(page).getByRole("heading")).toContainText("Việc tk-f1");
  // by attribute: a lookup by role does not see the page behind the dialog
  await expect(stageBox(page).locator("button[aria-expanded]")).toHaveAttribute("aria-expanded", "false");
  await closeRecord(page);
  await expect(fold(page, 6)).toBeFocused();
});

test("AC247: closing the dialog of a step whose button went away, with no fold in the stage, leaves the focus on the stage", async ({ page }) => {
  await openLoop(page, loopWorld(loopRun(0)));
  await button(page, "tk-a0").click();
  await expect(rows(page)).toHaveText(["lời của tk-a0"]);
  // the next round, as an old host answers it: no `loopTasks`, and its steps have no Task yet
  const next = loopRun(1);
  const stage = next.stages[0] as { steps: { task?: string }[]; loopTasks?: unknown };
  delete stage.loopTasks;
  for (const step of stage.steps) delete step.task;
  await hostRuns(page, next);
  await expect(button(page, "tk-a0")).toHaveCount(0);
  await closeRecord(page);
  await expect(stageBox(page)).toBeFocused();
});

test("AC247: the fold and its rows work with the keyboard alone", async ({ page }) => {
  await openLoop(page, loopWorld(loopRun(1)));
  await button(page, "tk-b1").focus();
  await page.keyboard.press("Tab");
  await expect(fold(page, 3)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(fold(page, 3)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(button(page, "tk-a0")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(["lời của tk-a0"]);
  await closeRecord(page);
  await expect(button(page, "tk-a0")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(fold(page, 3)).toHaveAttribute("aria-expanded", "false");
});

test("AC247: in English the fold and the rows of a fix loop are English", async ({ page }) => {
  await openLoop(page, loopWorld(loopRun(1, true)), "en");
  const box = stageBox(page);
  await box.getByRole("button", { name: "Earlier rounds (3)" }).click();
  await expect(loopRow(page, "tk-f1")).toContainText("Who fixes");
  await expect(loopRow(page, "tk-f1")).toContainText("Fix round 2");
  await expect(loopRow(page, "tk-a0")).toContainText("First run");
  await expect(loopRow(page, "tk-f0")).toContainText("Fix round 1");
  for (const word of ["Người sửa", "Vòng sửa", "Lần đầu", "Các vòng trước", "Bản ghi"]) await expect(box).not.toContainText(word);
  for (const id of ["tk-f1", "tk-a0"]) await expect(button(page, id)).toHaveAccessibleName(/^Record: /);
});

test("AC248: a run with no loopTasks, as an old host answers, shows the stage as before: its steps, no fixer row and no fold", async ({ page }) => {
  const run = loopRun(2);
  delete (run.stages[0] as { loopTasks?: unknown }).loopTasks;
  await openLoop(page, loopWorld(run));
  await expect(button(page, "tk-b2")).toBeVisible();
  expect(await onScreen(page)).toEqual(["tk-a2", "tk-b2"]);
  await expect(stageBox(page)).toContainText("Vòng sửa 2");
  await expect(stageBox(page)).not.toContainText("Người sửa");
  await expect(stageBox(page)).not.toContainText("Các vòng trước");
  await expect(stageBox(page).locator("button[aria-expanded]")).toHaveCount(0);
});

test("AC248: on a host without records a fix loop shows no record button, no fixer row and no fold", async ({ page }) => {
  await openLoop(page, loopWorld(loopRun(2, true), { records: {} }));
  await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(0);
  await expect(stageBox(page)).toContainText("Developer");
  await expect(stageBox(page).locator('[data-testid^="run-record-"]')).toHaveCount(0);
  await expect(stageBox(page)).not.toContainText("Người sửa");
  await expect(stageBox(page)).not.toContainText("Các vòng trước");
  await expect(stageBox(page).locator("button[aria-expanded]")).toHaveCount(0);
});
