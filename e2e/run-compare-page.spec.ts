import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// V5-8 (IKE-494): what a screen reader and the eye get of the picker and of the other run's column. IKE-502: the figures of the diagram's panel.

const run = (id: string, createdAt: string) => ({
  id,
  workflowId: "wf",
  name: "Ship it",
  taskId: `tk-${id}`,
  state: "done",
  ticket: "DEMO-1",
  createdAt,
  endedAt: createdAt,
  decidedBy: "desktop",
  settings: { runtime: "claude" },
  trace: {},
  stages: [{ id: "build", name: "Build", state: "succeeded", round: 0, manual: false, steps: [] }],
});

async function openRun(page: Page, nodes: unknown[] = []) {
  const graph = (id: string) => ({ run: id, roles: {}, nodes, edges: [] });
  await installTauri(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [run("wr-1", "2026-12-29T07:00:00Z"), run("wr-2", "2026-12-26T07:00:00Z")],
    wfNodes: { "wr-1": graph("wr-1"), "wr-2": graph("wr-2") },
  } as unknown as Fake);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}

test("the picker says to choose, and the header of the other column is its time, not its button", async ({ page }) => {
  const view = await openRun(page);
  await view.getByRole("button", { name: "So sánh với…" }).click();

  const picker = view.getByRole("combobox", { name: "So sánh với…" });
  await expect(picker).toHaveText("Chọn một lần chạy đã kết thúc");
  await picker.click();
  await page.getByRole("option").click();
  await expect(view.getByRole("table").getByRole("columnheader").nth(2)).toHaveAccessibleName(/^26\/12 \d\d:\d\d$/);
});

test("IKE-502: the panel says ít nhất before a time, a cost and turns that one lần chạy did not give", async ({ page }) => {
  const tried = (attempt: number, more: Record<string, unknown>) => ({
    execution: `ex-${attempt}`,
    round: 0,
    attempt,
    outcome: "succeeded",
    startedAt: "2026-12-29T07:00:00Z",
    ...more,
  });
  const tries = [tried(1, { outcome: "lost" }), tried(2, { ms: 5000, costUsd: 0.25, turns: 2 })];
  const view = await openRun(page, [{ id: "build:ui", kind: "agent", stage: "build", state: "succeeded", attempts: 2, tries }]);
  await view.getByRole("group", { name: "Cách xem lần chạy" }).getByRole("button", { name: "Sơ đồ" }).click();
  await view.getByTestId("run-node-build:ui").click();
  const panel = view.getByTestId("run-node-panel");
  for (const said of [/Tổng thời lượng\s*ít nhất 5 giây/, /Chi phí\s*ít nhất \$0\.25/, /Lượt\s*ít nhất 2/]) await expect(panel).toContainText(said);
});

test("IKE-502: with one lần chạy the panel's label is as it was", async ({ page }) => {
  const tries = [{ execution: "ex-1", round: 0, attempt: 1, outcome: "succeeded", startedAt: "2026-12-29T07:00:00Z", ms: 5000 }];
  const view = await openRun(page, [{ id: "build:ui", kind: "agent", stage: "build", state: "succeeded", attempts: 1, tries }]);
  await view.getByRole("group", { name: "Cách xem lần chạy" }).getByRole("button", { name: "Sơ đồ" }).click();
  await view.getByTestId("run-node-build:ui").click();
  const panel = view.getByTestId("run-node-panel");
  await expect(panel).toContainText(/Thời lượng\s*5 giây/);
  await expect(panel).not.toContainText("Tổng thời lượng");
});
