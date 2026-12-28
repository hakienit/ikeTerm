import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, pushChecks, setFake, type Fake } from "./mock";

// AC43: the checks of a stage as they move (docs/v4-quality-gates-spec.md 13.5). The host pushes `wfrun.updated` when the row of a stage's
// check changes; `Event::Checks` is not for this view. What a still run shows is in push-gate.spec.ts, the editor's field (AC38) in host-copy.spec.ts.

const NOW = new Date().toISOString();
const stage = (checks: unknown[] | undefined, more: Record<string, unknown> = {}) => ({
  id: "ship",
  name: "Push",
  state: "running",
  round: 0,
  manual: false,
  steps: [],
  ...(checks && { checks }),
  ...more,
});
const run = (stages: unknown[], more: Record<string, unknown> = {}) => ({
  id: "wr-1",
  workflowId: "wf",
  name: "Ship it",
  taskId: "tk-1",
  state: "running",
  ticket: "",
  createdAt: NOW,
  decidedBy: "desktop",
  settings: { runtime: "claude" },
  trace: {},
  stages,
  ...more,
});

async function boot(page: Page, first: unknown) {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [first], records: { local: {} } } as unknown as Fake);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
}
async function openRun(page: Page, first: unknown) {
  await boot(page, first);
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}
/** The host has a newer run and says so. */
async function moved(page: Page, next: unknown) {
  await setFake(page, { wfRuns: [next] } as unknown as Fake);
  await emit(page, "task-event", { kind: "wfrun.updated", task: {}, execution: null, run: next });
}
const calls = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;

test("AC43: a stage's check goes through its states as the run is updated, and the run ends failed naming it", async ({ page }) => {
  const view = await openRun(page, run([stage(undefined)]));
  const ship = view.getByTestId("run-stage-ship");
  await expect(ship).toBeVisible();
  await expect(ship.getByRole("list", { name: "Kiểm tra" })).toHaveCount(0);

  const row = ship.getByTestId("stage-check-test");
  const word = (text: string) => row.getByText(text, { exact: true });
  const check = (state: string, more: Record<string, unknown> = {}) => ({ name: "test", state, id: "ck-1", ...more });

  await moved(page, run([stage([check("waiting"), { name: "lint", state: "never" }])]));
  await expect(word("Chờ chạy")).toBeVisible();
  await expect(ship.getByTestId("stage-check-lint").getByText("Chưa chạy", { exact: true })).toBeVisible();

  await moved(page, run([stage([check("running")])]));
  await expect(word("Đang chạy")).toBeVisible();
  await expect(ship.getByTestId("stage-check-lint")).toHaveCount(0);

  // failed, unfenced, on a file the agent changed; a fixer is put to work on it
  const failed = check("failed", { exitCode: 1, fenced: false, flagged: ["package.json"] });
  await moved(page, run([stage([failed], { checkFixes: ["tk-fix-1"] })]));
  await expect(word("Không đạt")).toBeVisible();
  await expect(row).toContainText("Mã thoát 1");
  await expect(word("Không rào")).toBeVisible();
  await expect(row).toContainText("Tác tử đã sửa package.json: nó quyết định kiểm tra chạy gì.");
  await expect(ship).toContainText("Sửa kiểm tra 1");

  await moved(page, run([stage([check("passed", { exitCode: 0 })], { checkFixes: ["tk-fix-1"] })]));
  await expect(word("Đạt")).toBeVisible();
  await expect(row).toContainText("Mã thoát 0");
  await expect(word("Không rào")).toHaveCount(0);
  await expect(row).not.toContainText("package.json");

  for (const [state, said] of [
    ["stale", "Cũ"],
    ["timeout", "Quá giờ"],
    ["stopped", "Đã dừng"],
    ["lost", "Mất liên lạc"],
    ["refused", "Không chạy"],
  ]) {
    await moved(page, run([stage([check(state)])]));
    await expect(word(said), state).toBeVisible();
  }
  // nothing was opened, so no output was asked for
  expect(await calls(page, "host_check_get")).toBe(0);

  const again = view.getByRole("button", { name: "Chạy lại kiểm tra của chặng" });
  await expect(again).toHaveCount(0);
  const note = "Kiểm tra chưa đạt: test (Không đạt)";
  await moved(page, run([stage([failed], { state: "failed", note })], { state: "failed", endedAt: NOW, failedChecks: ["test"] }));
  await expect(ship).toContainText(note);
  await expect(again).toBeVisible();
  await expect(view.getByRole("button", { name: "Chạy tiếp từ bước hỏng" })).toHaveCount(0);
});

test("AC43: a push of the host's checks alone reads nothing of the run; the wfrun.updated after it does", async ({ page }) => {
  const check = (state: string) => [stage([{ name: "test", state, id: "ck-1" }])];
  const view = await openRun(page, run(check("running")));
  const row = view.getByTestId("stage-check-test");
  await expect(row.getByText("Đang chạy", { exact: true })).toBeVisible();
  const before = [await calls(page, "wfrun_get"), await calls(page, "wfrun_list")];

  await setFake(page, { wfRuns: [run(check("passed"))] } as unknown as Fake);
  await pushChecks(page, "/r/app");
  await page.waitForTimeout(500);
  expect([await calls(page, "wfrun_get"), await calls(page, "wfrun_list")]).toEqual(before);
  await expect(row.getByText("Đang chạy", { exact: true })).toBeVisible();

  await moved(page, run(check("passed")));
  await expect(row.getByText("Đạt", { exact: true })).toBeVisible();
});

// "Trang chủ" takes no push: it reads again every 10 seconds, here on a clock the test drives
test("AC43: a run that fails on a check while Trang chủ is open is listed there with the check's name", async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await boot(page, run([stage([{ name: "test", state: "running", id: "ck-1" }])]));
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Trang chủ" }).click();
  const line = page.getByText("Quy trình · Kiểm tra chưa đạt: test");
  await expect.poll(() => calls(page, "wfrun_list")).toBeGreaterThan(0);
  await expect(line).toHaveCount(0);
  await moved(
    page,
    run([stage([{ name: "test", state: "failed", id: "ck-1" }], { state: "failed" })], { state: "failed", endedAt: NOW, failedChecks: ["test"] }),
  );
  await page.clock.runFor(10_500);
  await expect(line).toBeVisible();
});
