import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake, stagePushGate, type Fake } from "./mock";

// V5-5, first half (IKE-486): "Sơ đồ" of a run (docs/v5-run-canvas-spec.md, AC17 to AC26). The host's read of the graph is V5-3; here the mocked
// host answers it, in the shape of 14.2. The panel of a node (AC20, AC21, AC24, AC28, AC59, AC60) is at the end.

const NOW = new Date().toISOString();
const run = (stages: string[], more: Record<string, unknown> = {}) => ({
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
  stages: stages.map((id) => ({ id, name: `Giai đoạn ${id}`, state: "running", round: 0, manual: false, steps: [] })),
  ...more,
});
const node = (stage: string, name: string, kind: string, state = "pending", more: Record<string, unknown> = {}) => ({
  id: `${stage}:${name}`,
  kind,
  stage,
  state,
  attempts: 0,
  ...more,
});
/** A run's graph, every node of a stage after the one before it unless `edges` says otherwise. */
const graph = (nodes: ReturnType<typeof node>[], edges?: [string, string][]) => ({
  run: "wr-1",
  roles: { dev: "Giao diện", api: "Máy chủ", fix: "Sửa lỗi" },
  nodes,
  edges: (edges ?? nodes.slice(1).map((n, i) => [nodes[i].id, n.id])).map(([from, to]) => ({ from, to })),
});
const tried = (outcome: string, ms?: number, attempt = 1) => ({ execution: `ex-${attempt}`, round: 0, attempt, outcome, startedAt: NOW, ms });

const BUILD = graph(
  [
    node("build", ".fork", "fork", "succeeded"),
    node("build", "ui", "agent", "succeeded", { role: "dev", attempts: 2, tries: [tried("failed", 5000), tried("succeeded", 131000, 2)] }),
    node("build", "api", "agent", "running", { role: "api", attempts: 1, tries: [tried("running")] }),
    node("build", ".join", "join"),
    node("build", ".fix", "loop", "defects_left", { role: "fix", round: 2, max: 3 }),
    node("build", ".checks", "check", "skipped", { why: "before", checks: ["test", "lint"] }),
    node("build", ".gate", "approval", "waiting", { label: "Duyệt bản dựng" }),
    node("build", ".push", "push", "cancelled"),
    node("build", "qa", "agent", "failed", { role: "qa", attempts: 1, tries: [tried("lost")] }),
    node("build", "docs", "agent", "retry", { role: "docs" }),
  ],
  [
    ["build:.fork", "build:ui"],
    ["build:.fork", "build:api"],
    ["build:ui", "build:.join"],
    ["build:api", "build:.join"],
    ["build:.join", "build:.fix"],
    ["build:.fix", "build:.fork"],
    ["build:.fix", "build:.checks"],
    ["build:.checks", "build:.gate"],
    ["build:.gate", "build:.push"],
    ["build:.push", "build:qa"],
    ["build:qa", "build:docs"],
  ],
);
/** `stages` stages of five nodes each, one after another. */
const long = (stages: number, waiting?: string) => {
  const ids = Array.from({ length: stages }, (_, i) => `s${i}`);
  const nodes = ids.flatMap((s) => ["a", "b", "c", "d", "e"].map((n) => node(s, n, "agent", `${s}:${n}` === waiting ? "waiting" : "pending", { role: "dev" })));
  return { stages: ids, graph: graph(nodes) };
};

async function openRun(page: Page, fake: Record<string, unknown>, en = false) {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [run(["build"])], wfNodes: { "wr-1": BUILD }, ...fake } as unknown as Fake);
  await page.addInitScript((english) => {
    localStorage.setItem("iketerm.agentsLayout", "list");
    if (english) localStorage.setItem("iketerm.lang", "en");
  }, en);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: en ? "View" : "Chế độ xem" })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: en ? "View" : "Cách xem", exact: true })
    .getByRole("button", { name: en ? "Workflow" : "Quy trình", exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}
const pick = (view: Locator, name: string) => view.getByRole("group", { name: "Cách xem lần chạy" }).getByRole("button", { name, exact: true });
async function openGraph(page: Page, fake: Record<string, unknown> = {}) {
  const view = await openRun(page, fake);
  await pick(view, "Sơ đồ").click();
  return view;
}
const asked = async (page: Page) => (await callsTo(page, "host_wfrun_nodes")).map((c) => c.args as { id: string; hostId?: string });
const reads = async (page: Page) => (await asked(page)).length;
const at = async (l: Locator) => (await l.boundingBox())!;
const inside = async (l: Locator, frame: Locator) => {
  const [a, b] = [await at(l), await at(frame)];
  return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
};
const push = (page: Page, event: Record<string, unknown>) => emit(page, "task-event", { task: {}, execution: null, ...event });

test("AC17: a run is shown as a list or as a diagram, the list first", async ({ page }) => {
  const view = await openRun(page, {});
  await expect(view.getByTestId("run-stage-build")).toBeVisible();
  await expect(pick(view, "Danh sách")).toHaveAttribute("aria-pressed", "true");
  expect(await reads(page)).toBe(0);
  await pick(view, "Sơ đồ").click();
  await expect(view.getByTestId("run-canvas")).toBeVisible();
  await expect(view.getByTestId("run-stage-build")).toHaveCount(0);
  await pick(view, "Danh sách").click();
  await expect(view.getByTestId("run-stage-build")).toBeVisible();
  await expect(view.getByTestId("run-canvas")).toHaveCount(0);
});

test("AC18: each node has its name, its state word, its attempts and its duration", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1400 });
  const view = await openGraph(page);
  const words: [string, string][] = [
    ["ui", "Xong"],
    ["api", "Đang chạy"],
    [".join", "Chưa tới"],
    [".fix", "Còn lỗi chặn"],
    [".checks", "Đã bỏ qua"],
    [".gate", "Chờ bạn"],
    [".push", "Đã hủy"],
    ["qa", "Hỏng"],
    ["docs", "Chờ thử lại"],
  ];
  for (const [name, word] of words) await expect(view.getByTestId(`run-node-build:${name}`)).toContainText(word);
  const ui = view.getByTestId("run-node-build:ui");
  await expect(ui).toContainText("Giao diện");
  await expect(ui).toContainText("Lần 2/2 · 2 phút 11 giây");
  await expect(view.getByTestId("run-node-build:.fix")).toContainText("Sửa lỗi · Vòng 2/3");
  await expect(view.getByTestId("run-node-build:.checks")).toContainText("test, lint");
  await expect(view.getByTestId("run-node-build:qa")).toContainText("Mất liên lạc");
  await expect(view.getByTestId("run-node-build:.gate")).toContainText("Duyệt bản dựng");
  // running turns, done does not; the two share a colour
  await expect(view.getByTestId("run-node-build:api").locator(".animate-spin")).toHaveCount(1);
  await expect(ui.locator(".animate-spin")).toHaveCount(0);
  // the reason is in the node's name for a screen reader
  await expect(view.getByRole("button", { name: "Kiểm tra, Đã bỏ qua, test, lint, Một bước trước đó không xong." })).toBeVisible();
  await expect(view.locator(".react-flow__edge")).toHaveCount(BUILD.edges.length);
});

test("AC18: the run list and the stage say running with a turning mark", async ({ page }) => {
  const view = await openRun(page, { wfRuns: [run(["build"]), run(["build"], { id: "wr-2", state: "done" })] });
  await expect(view.getByTestId("run-wr-1").locator(".animate-spin")).toHaveCount(1);
  await expect(view.getByTestId("run-wr-2").locator(".animate-spin")).toHaveCount(0);
  await expect(view.getByTestId("run-stage-build").locator(".animate-spin")).toHaveCount(1);
});

test("AC19: read on open, on a push of this run and on Làm mới, never on a timer", async ({ page }) => {
  const view = await openGraph(page);
  const api = view.getByTestId("run-node-build:api");
  await expect(api).toContainText("Đang chạy");
  const opened = await reads(page);
  await page.waitForTimeout(1500);
  await push(page, { kind: "wfrun.updated", run: run(["build"], { id: "wr-other" }) });
  await push(page, { kind: "gate.decided", gate: { id: "g", run: "wr-other", kind: "stage", state: "approved" } });
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(opened);

  const moved = { ...BUILD, nodes: BUILD.nodes.map((n) => (n.id === "build:api" ? { ...n, state: "succeeded" } : n)) };
  await setFake(page, { wfNodes: { "wr-1": moved } } as unknown as Fake);
  await push(page, { kind: "wfrun.updated", run: run(["build"]) });
  await expect(api).toContainText("Xong");
  expect(await reads(page)).toBe(opened + 1);
  await push(page, { kind: "gate.decided", gate: { id: "g", run: "wr-1", kind: "stage", state: "approved" } });
  await expect.poll(() => reads(page)).toBe(opened + 2);
  await view.getByRole("button", { name: "Làm mới", exact: true }).click();
  await expect.poll(() => reads(page)).toBe(opened + 3);

  // not asked while the list is shown
  await pick(view, "Danh sách").click();
  await push(page, { kind: "wfrun.updated", run: run(["build"]) });
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(opened + 3);
});

test("AC19: a run of a remote host is read from that host, on its own pushes and when it is connected again", async ({ page }) => {
  // this machine holds a run of the same id: what it says is not about this one
  const far = { ...BUILD, nodes: BUILD.nodes.map((n) => (n.id === "build:api" ? { ...n, state: "pending" } : n)) };
  const view = await openRun(page, {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    remote: { h1: { workflows: [], gates: [], runs: [run(["build"], { name: "Far" })], nodes: { "wr-1": far } } },
  });
  await view.getByTestId("run-h1/wr-1").click();
  await pick(view, "Sơ đồ").click();
  await expect(view.getByTestId("run-node-build:api")).toContainText("Chưa tới");
  expect(await asked(page)).toEqual([{ hostId: "h1", id: "wr-1" }]);

  await push(page, { hostId: "local", kind: "wfrun.updated", run: run(["build"]) });
  await push(page, { hostId: "local", kind: "gate.decided", gate: { id: "g", run: "wr-1", kind: "stage", state: "approved" } });
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(1);
  await push(page, { hostId: "h1", kind: "wfrun.updated", run: run(["build"]) });
  await expect.poll(() => reads(page)).toBe(2);
  await push(page, { hostId: "h1", kind: "gate.decided", gate: { id: "g", run: "wr-1", kind: "stage", state: "approved" } });
  await expect.poll(() => reads(page)).toBe(3);
  await emit(page, "host-state", { hostId: "h1", state: "connected" });
  await expect.poll(() => reads(page)).toBe(4);
  expect((await asked(page)).every((a) => a.hostId === "h1")).toBe(true);
});

test("AC19: an answer that comes late changes nothing of the run shown by then", async ({ page }) => {
  const other = graph([node("build", "only", "agent", "succeeded", { role: "dev" })]);
  const view = await openRun(page, {
    wfRuns: [run(["build"]), run(["build"], { id: "wr-2", name: "Other" })],
    wfNodes: { "wr-1": BUILD, "wr-2": other },
    hostFault: { local: { host_wfrun_nodes: { delayMs: 2000 } } },
  });
  await pick(view, "Sơ đồ").click();
  await expect.poll(() => reads(page)).toBe(1);
  await setFake(page, { hostFault: {} });
  await view.getByTestId("run-wr-2").click();
  await expect(view.getByTestId("run-node-build:only")).toBeVisible();
  // the answer about the first run is here by now
  await page.waitForTimeout(2500);
  await expect(view.getByTestId("run-node-build:only")).toBeVisible();
  await expect(view.getByTestId("run-node-build:ui")).toHaveCount(0);
});

test("AC19: changes pushed while a read is out are answered by one read after it", async ({ page }) => {
  const view = await openGraph(page);
  await expect(view.getByTestId("run-node-build:api")).toContainText("Đang chạy");
  const before = await reads(page);
  await setFake(page, { hostFault: { local: { host_wfrun_nodes: { delayMs: 1500 } } } });
  await view.getByRole("button", { name: "Làm mới", exact: true }).click();
  for (let i = 0; i < 3; i++) await push(page, { kind: "wfrun.updated", run: run(["build"]) });
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(before + 1);
  await expect.poll(() => reads(page), { timeout: 10000 }).toBe(before + 2);
  await page.waitForTimeout(2000);
  expect(await reads(page)).toBe(before + 2);
});

test("AC22: the diagram is moved and zoomed with the keyboard", async ({ page }) => {
  const view = await openGraph(page);
  const canvas = view.getByTestId("run-canvas");
  const api = view.getByTestId("run-node-build:api");
  await expect(api).toBeVisible();
  // where the node stands in the canvas: the page may scroll to the canvas when it takes the focus
  const where = async () => {
    const [n, c] = [await at(api), await at(canvas)];
    return { x: Math.round(n.x - c.x), y: Math.round(n.y - c.y), width: n.width };
  };
  const start = await where();
  await canvas.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await where()).y).toBe(start.y - 40);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await where()).x).toBe(start.x - 40);
  await page.keyboard.press("+");
  await expect.poll(async () => (await at(api)).width).toBeGreaterThan(start.width);
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await expect.poll(async () => (await at(api)).width).toBeLessThan(start.width);
  await page.keyboard.press("0");
  await expect.poll(async () => (await where()).y).toBe(start.y);
  for (const name of ["Phóng to", "Thu nhỏ", "Về đầu"]) {
    await view.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
  }
  await expect.poll(async () => (await where()).y).toBe(start.y);
});

test("AC23: Tab reaches the 200th node and brings it into view", async ({ page }) => {
  const big = long(40);
  const view = await openGraph(page, { wfRuns: [run(big.stages)], wfNodes: { "wr-1": big.graph } });
  const canvas = view.getByTestId("run-canvas");
  await expect(view.getByTestId("run-node-s0:a")).toBeVisible();
  await canvas.focus();
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.id);
  // each node Tab stops on is whole in the canvas, not only the ones that were fully out of sight
  const whole = () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      const n = document.activeElement!.getBoundingClientRect();
      const c = document.querySelector('[data-testid="run-canvas"]')!.getBoundingClientRect();
      return n.top >= c.top && n.bottom <= c.bottom && n.left >= c.left && n.right <= c.right;
    });
  const cut: string[] = [];
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press("Tab");
    if (!(await whole())) cut.push((await focused())!);
  }
  expect(cut).toEqual([]);
  expect(await focused()).toBe("s39:e");
  await expect(view.getByTestId("run-node-s39:e")).toContainText("Chưa tới");
  await page.keyboard.press("Enter");
  await expect(view.getByTestId("run-node-panel")).toContainText("Chưa tới nút này.");
});

test("AC23: a long run opens at the node that waits, and its stages are a press away", async ({ page }) => {
  const big = long(12, "s7:c");
  const view = await openGraph(page, { wfRuns: [run(big.stages)], wfNodes: { "wr-1": big.graph } });
  const canvas = view.getByTestId("run-canvas");
  await expect.poll(() => inside(view.getByTestId("run-node-s7:c"), canvas)).toBe(true);
  await view.getByRole("navigation", { name: "Nhảy tới giai đoạn" }).getByRole("button", { name: "Giai đoạn s11" }).click();
  await expect.poll(() => inside(view.getByTestId("run-node-s11:a"), canvas)).toBe(true);
  // nothing runs: no button that goes to it
  await expect(view.getByRole("button", { name: "Tới nút đang chạy" })).toHaveCount(0);
});

test("AC23: many stages do not push the diagram out of the window", async ({ page }) => {
  const big = long(60);
  const view = await openGraph(page, { wfRuns: [run(big.stages)], wfNodes: { "wr-1": big.graph } });
  const nav = view.getByRole("navigation", { name: "Nhảy tới giai đoạn" });
  await expect(nav).toBeVisible();
  expect((await at(nav)).height).toBeLessThanOrEqual(56);
});

test("AC18: in a narrow window the steps side by side stand one under another", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const view = await openGraph(page);
  const [ui, api] = [view.getByTestId("run-node-build:ui"), view.getByTestId("run-node-build:api")];
  await expect(ui).toBeVisible();
  expect(Math.round((await at(ui)).y)).toBe(Math.round((await at(api)).y));
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(async () => Math.round((await at(api)).x - (await at(ui)).x)).toBe(0);
  await expect(view.getByTestId("run-canvas").getByText("Song song")).toBeVisible();
});

test("AC18: a resize into the other form keeps the focus, the open panel and what was looked at", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const view = await openGraph(page);
  const node = view.locator('.react-flow__node[data-id="build:api"]');
  const canvas = view.getByTestId("run-canvas");
  await node.focus();
  const held = await node.elementHandle();
  for (const width of [800, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    // the stacked form has the two steps in one column: that is when the drawing is the other one
    const x = async (id: string) => (await view.getByTestId(`run-node-${id}`).boundingBox())!.x;
    await expect.poll(async () => Math.round((await x("build:api")) - (await x("build:ui"))) === 0).toBe(width === 800);
    await expect(node).toBeFocused();
    expect(await held!.evaluate((e) => e.isConnected)).toBe(true);
    await expect
      .poll(async () => (await at(node)).y >= (await at(canvas)).y && (await at(node)).y < (await at(canvas)).y + (await at(canvas)).height)
      .toBe(true);
  }
  await page.keyboard.press("Enter");
  await expect(view.getByTestId("run-node-panel")).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(view.getByTestId("run-node-panel")).toBeVisible();
});

test("AC18: the drawing put away by a narrow window gives its focus to the panel, and Escape still closes it", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const view = await openGraph(page);
  await open(view, "build:api");
  const node = view.locator('.react-flow__node[data-id="build:api"]');
  await node.focus();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(panel(view).getByRole("button", { name: "Về sơ đồ" })).toBeVisible();
  await expect(panel(view)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(view)).toHaveCount(0);
  await expect(node).toBeFocused();
});

test("AC24: looking at the diagram sends no command", async ({ page }) => {
  const view = await openRun(page, {});
  await expect(view.getByTestId("run-stage-build")).toBeVisible();
  await pick(view, "Sơ đồ").click();
  // opening a node reads, and sends nothing that changes the run
  await view.getByTestId("run-node-build:ui").click();
  await expect(view.getByTestId("run-node-panel")).toBeVisible();
  await view.getByTestId("run-canvas").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  for (const cmd of ["wfrun_cancel", "wfrun_resume", "wfrun_stage_done", "wfrun_start", "wfrun_delete", "gate_decide"])
    expect(await callsTo(page, cmd), cmd).toHaveLength(0);
});

test("AC25: a host that cannot draw a run says so, and the list still works", async ({ page }) => {
  const view = await openGraph(page, { wfNodes: {} });
  await expect(view.getByTestId("run-graph-old")).toHaveText(
    "Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.",
  );
  await expect(view.getByTestId("run-canvas")).toHaveCount(0);
  await pick(view, "Danh sách").click();
  await expect(view.getByTestId("run-stage-build")).toBeVisible();
});

test("AC25: loading, empty, a failed read and a host not ready", async ({ page }) => {
  const view = await openRun(page, { hostFault: { local: { host_wfrun_nodes: { delayMs: 1500 } } } });
  await pick(view, "Sơ đồ").click();
  await expect(view.getByRole("status")).toHaveText("Đang đọc sơ đồ…");
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();

  const again = view.getByRole("button", { name: "Làm mới", exact: true });
  await pick(view, "Danh sách").click();
  await setFake(page, { hostFault: { local: { host_wfrun_nodes: { error: "mất kết nối tới host" } } } });
  await pick(view, "Sơ đồ").click();
  const error = view.getByTestId("run-graph-error");
  await expect(error).toHaveText("Chưa đọc được sơ đồ: mất kết nối tới host");
  await setFake(page, { hostFault: {}, wfNodes: { "wr-1": graph([]) } } as unknown as Fake);
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(view.getByText("Lần chạy này không có nút nào.")).toBeVisible();
  await expect(error).toHaveCount(0);
  await expect(again).toBeFocused();

  // the button goes when the drawing comes: the focus moves to the drawing
  await setFake(page, { wfNodes: { "wr-1": BUILD } } as unknown as Fake);
  await page.keyboard.press("Enter");
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  await expect(view.getByTestId("run-canvas")).toBeFocused();
  // a later read that fails keeps the drawing
  await setFake(page, { hostFault: { local: { host_wfrun_nodes: { error: "host bận" } } } });
  await again.click();
  await expect(error).toContainText("host bận");
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();

  // not ready: said in the app's words, not the error's, and the drawing stays
  await setFake(page, { hostFault: { local: { host_wfrun_nodes: { error: { code: "no_host", message: "chưa nối" } } } } } as unknown as Fake);
  await again.click();
  await expect(error).toHaveText("Host chưa sẵn sàng.");
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  await setFake(page, { hostFault: {} });
  await again.click();
  await expect(error).toHaveCount(0);
});

test("AC26: in English", async ({ page }) => {
  const view = await openRun(page, {}, true);
  await view.getByRole("group", { name: "How the run is shown" }).getByRole("button", { name: "Diagram", exact: true }).click();
  await expect(view.getByTestId("run-node-build:ui")).toContainText("Run 2/2 · 2 min 11 s");
  await expect(view.getByTestId("run-node-build:.fix")).toContainText("Fix loop");
  await expect(view.getByTestId("run-node-build:.fix")).toContainText("Round 2/3");
  await expect(view.getByRole("button", { name: "Back to top" })).toBeVisible();
});

// The panel of a node (IKE-486, second half).

const panel = (view: Locator) => view.getByTestId("run-node-panel");
/** Opens a node by keyboard: it may be out of sight of the canvas, where a pointer cannot reach it. */
const open = async (view: Locator, id: string) => {
  await view.locator(`.react-flow__node[data-id="${id}"]`).press("Enter");
  await expect(panel(view)).toBeVisible();
  return panel(view);
};
const texts = async (page: Page) => (await callsTo(page, "host_wfrun_node_text")).map((c) => c.args);
const kept = (text: string, more: Record<string, unknown> = {}) => ({ text, ...more });

/** What the host kept for `build:ui`, on its second lần chạy. */
const UI = {
  state: "ok",
  execution: "ex-2",
  round: 0,
  attempt: 2,
  input: kept("Làm trang đăng nhập"),
  output: kept('<a href="http://evil.example/x">bấm</a> ![a](http://evil.example/p.png) [b](http://evil.example/y)\u001b[31m', {
    left: 2048,
    tail: "hết",
  }),
  whole: kept("Bạn là tác tử.\nLàm trang đăng nhập"),
};

test("AC20: the panel of an agent says its state, its times, each lần chạy and its text as plain text", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("evil.example") && asked.push(r.url()));
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": UI } } });
  const box = await open(view, "build:ui");
  await expect(box.getByRole("heading", { name: "Giao diện" })).toBeVisible();
  await expect(box).toContainText("Xong");
  for (const term of ["Bắt đầu", "Kết thúc", "Chi phí", "Lượt"]) await expect(box).toContainText(term);
  await expect(box).toContainText("2 phút 11 giây");
  await expect(box.getByRole("listitem").filter({ hasText: "Lần 1" })).toContainText("5 giây");
  const out = box.getByRole("group", { name: "Đầu ra" });
  await expect(out).toContainText('<a href="http://evil.example/x">bấm</a> ![a](http://evil.example/p.png)');
  await expect(out).toContainText("⟨U+001B⟩[31m");
  await expect(out).toContainText("Đã bỏ 2.0 KB ở giữa");
  await expect(out).toContainText("hết");
  // what is cut off by the box is scrolled to, by keyboard too: the box takes the focus
  await expect(out).toHaveCSS("overflow-y", "auto");
  await expect(out).toHaveAttribute("tabindex", "0");
  await expect(box.locator("a, img, iframe")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("AC20: a reason, a cut connection, a failure, a note, and text the host would not give", async ({ page }) => {
  const view = await openGraph(page, {
    wfTexts: {
      "wr-1": {
        "build:qa": { state: "ok", execution: "ex-1", round: 0, attempt: 1, failure: kept("hết giờ"), note: kept("Ghi của bước") },
        "build:ui": { state: "secrets_unread", input: kept("không được thấy") },
      },
    },
  });
  const qa = await open(view, "build:qa");
  await expect(qa).toContainText("Mất liên lạc");
  await expect(qa.getByRole("group", { name: "Lỗi" })).toHaveText("hết giờ");
  await expect(qa.getByRole("group", { name: "Ghi chú" })).toHaveText("Ghi của bước");
  await expect(await open(view, "build:.checks")).toContainText("Một bước trước đó không xong.");
  const ui = await open(view, "build:ui");
  await expect(ui).toContainText("Không hiện được chữ của nút này: chưa đọc được kho khóa để lọc.");
  await expect(ui).not.toContainText("không được thấy");
  await expect(ui.getByRole("button", { name: "Xem toàn bộ" })).toHaveCount(0);
});

test("the panel says the runtime's own sentences for a failure in the page's language", async ({ page }) => {
  const failed = (failure: string) => ({ state: "ok", execution: "ex-1", round: 0, attempt: 1, failure: kept(failure) });
  const view = await openGraph(page, {
    wfTexts: { "wr-1": { "build:qa": failed("claude exited with code 2 before it answered"), "build:ui": failed("claude stopped on an error") } },
  });
  await expect((await open(view, "build:qa")).getByRole("group", { name: "Lỗi" })).toHaveText("Claude thoát với mã 2 trước khi trả lời.");
  await expect((await open(view, "build:ui")).getByRole("group", { name: "Lỗi" })).toHaveText("Claude dừng vì lỗi.");
});

test("AC21: text is read when a panel opens, for its node, the whole prompt when pressed, and nothing is kept", async ({ page }) => {
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": UI } } });
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  expect(await texts(page)).toEqual([]);
  let box = await open(view, "build:ui");
  const input = () => box.getByRole("group", { name: "Đầu vào" });
  await expect(input()).toHaveText("Làm trang đăng nhập");
  expect(await texts(page)).toEqual([{ id: "wr-1", node: "build:ui" }]);
  await box.getByRole("button", { name: "Xem toàn bộ" }).click();
  await expect(input()).toContainText("Bạn là tác tử.");
  await expect(box.getByRole("group", { name: "Đầu ra" })).toBeVisible();
  expect((await texts(page)).at(-1)).toEqual({ id: "wr-1", node: "build:ui", whole: true });
  await box.getByRole("button", { name: "Đóng khung nút" }).click();
  await expect(panel(view)).toHaveCount(0);
  await expect(view).not.toContainText("Bạn là tác tử.");
  await setFake(page, { wfTexts: { "wr-1": { "build:ui": { ...UI, input: kept("Việc mới") } } } });
  box = await open(view, "build:ui");
  await expect(input()).toHaveText("Việc mới");
  expect(await texts(page)).toHaveLength(3);
});

test("AC20: the whole prompt of a newer lần chạy makes the panel read again, and a slow read is asked once", async ({ page }) => {
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": UI } } });
  const box = await open(view, "build:ui");
  await expect(box.getByRole("group", { name: "Đầu vào" })).toHaveText("Làm trang đăng nhập");
  await setFake(page, {
    wfTexts: { "wr-1": { "build:ui": { ...UI, execution: "ex-3", attempt: 3, input: kept("Việc của lần 3") } } },
    hostFault: { local: { host_wfrun_node_text: { delayMs: 600 } } },
  });
  const all = box.getByRole("button", { name: "Xem toàn bộ" });
  await all.click();
  await expect(all).toBeDisabled();
  await expect(box.getByRole("group", { name: "Đầu vào" })).toHaveText("Việc của lần 3");
  expect(await texts(page)).toHaveLength(3);
});

test("AC20: host not ready and a failed read are said, and can be asked again", async ({ page }) => {
  const fault = (error: { code: string; message: string }) => ({ local: { host_wfrun_node_text: { error } } }) as never;
  const view = await openGraph(page, {
    wfTexts: { "wr-1": { "build:ui": UI } },
    hostFault: fault({ code: "no_host", message: "gone" }),
  });
  const box = await open(view, "build:ui");
  await expect(box).toContainText("Host chưa sẵn sàng.");
  await setFake(page, { hostFault: fault({ code: "internal", message: "disk\u001b" }) });
  await box.getByRole("button", { name: "Thử lại" }).click();
  await expect(box).toContainText("Chưa đọc được chữ của nút: disk⟨U+001B⟩");
  await setFake(page, { hostFault: {} });
  await box.getByRole("button", { name: "Thử lại" }).click();
  await expect(box.getByRole("group", { name: "Đầu vào" })).toBeVisible();
});

test("AC22: Enter opens a node, Escape closes it and the focus is on the node again", async ({ page }) => {
  const view = await openGraph(page);
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  await view.getByTestId("run-canvas").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.id);
  expect(await focused()).toBe("build:ui");
  await page.keyboard.press("Enter");
  await expect(panel(view)).toBeFocused();
  await expect(view.getByRole("button", { name: /^Giao diện,/ })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(panel(view)).toHaveCount(0);
  await expect.poll(focused).toBe("build:ui");
  await page.keyboard.press(" ");
  await expect(panel(view)).toBeVisible();
});

test("AC22: the panel is beside the diagram when wide, under it when not, in its place when narrow", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const view = await openGraph(page);
  const canvas = view.getByTestId("run-canvas");
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  // how far the drawing's middle stands from the canvas's
  const off = async () => {
    const [ui, api, c] = [await at(view.getByTestId("run-node-build:ui")), await at(view.getByTestId("run-node-build:api")), await at(canvas)];
    return Math.round((ui.x + api.x + api.width) / 2 - (c.x + c.width / 2));
  };
  const before = await off();
  const box = await open(view, "build:ui");
  await expect.poll(async () => (await at(box)).x >= (await at(canvas)).x + (await at(canvas)).width).toBe(true);
  // the panel took room from the canvas, and the drawing moved with its middle
  await expect.poll(async () => Math.abs((await off()) - before)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(async () => (await at(box)).y >= (await at(canvas)).y + (await at(canvas)).height).toBe(true);
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(canvas).not.toBeInViewport();
  await box.getByRole("button", { name: "Về sơ đồ" }).click();
  await expect(panel(view)).toHaveCount(0);
  await expect(view.locator('.react-flow__node[data-id="build:ui"]')).toBeFocused();
});

test("AC21: the panel of a node of a remote host reads its text and its history from that host", async ({ page }) => {
  const view = await openRun(page, {
    hosts: [{ id: "h1", name: "build-01", destination: "me@build-01" }],
    remote: { h1: { workflows: [], gates: [], runs: [run(["build"], { name: "Far" })], nodes: { "wr-1": BUILD }, texts: { "wr-1": { "build:ui": UI } } } },
  });
  await view.getByTestId("run-h1/wr-1").click();
  await pick(view, "Sơ đồ").click();
  const box = await open(view, "build:ui");
  await expect(box.getByRole("group", { name: "Đầu vào" })).toHaveText("Làm trang đăng nhập");
  expect(await texts(page)).toEqual([{ hostId: "h1", id: "wr-1", node: "build:ui" }]);
  await expect.poll(async () => (await callsTo(page, "events_page")).map((c) => (c.args as { hostId?: string }).hostId)).toEqual(["h1"]);
});

const GATED = graph([node("build", ".gate", "approval", "waiting", { label: "Duyệt bản dựng", gate: { id: "gt-9", askedAt: "2026-12-29T07:00:00Z" } })]);
const gateRow = (id: string) => ({
  id,
  taskId: "tk-1",
  run: "wr-1",
  stage: "build",
  kind: "stage",
  state: "pending",
  askedAt: "2026-12-29T07:00:00Z",
});

test("AC24: Duyệt and Từ chối in the panel are the list's own command", async ({ page }) => {
  const view = await openGraph(page, { wfNodes: { "wr-1": GATED }, wfGates: [gateRow("gt-9")] });
  const box = await open(view, "build:.gate");
  await expect(box.getByRole("listitem")).toContainText(["Chờ bạn"]);
  expect(await callsTo(page, "gate_decide")).toEqual([]);
  await box.getByRole("button", { name: "Từ chối" }).click();
  await box.getByRole("button", { name: "Duyệt", exact: true }).click();
  expect((await callsTo(page, "gate_decide")).map((c) => c.args)).toEqual([
    { id: "gt-9", approve: false },
    { id: "gt-9", approve: true },
  ]);
});

test("AC24: a node answers for its own gate, not for another of the stage", async ({ page }) => {
  const view = await openGraph(page, { wfNodes: { "wr-1": GATED }, wfGates: [gateRow("gt-other")] });
  const box = await open(view, "build:.gate");
  await expect(box.getByRole("listitem")).toContainText(["Chờ bạn"]);
  await expect(box.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
});

test("AC24: the push of a node opens the same dialog, and Escape there leaves the panel", async ({ page }) => {
  const gate = stagePushGate({ run: "wr-1", stage: "build" });
  const view = await openGraph(page, {
    wfNodes: { "wr-1": graph([node("build", ".push", "push", "waiting", { gate: { id: gate.id, askedAt: gate.askedAt } })]) },
    wfGates: [gate],
  });
  const box = await open(view, "build:.push");
  await box.getByRole("button", { name: "Xem và duyệt push" }).click();
  await expect(page.getByTestId("push-gate-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("push-gate-dialog")).toHaveCount(0);
  await expect(panel(view)).toBeVisible();
});

test("AC24: Đã xong in the panel, and Escape does not throw away a note", async ({ page }) => {
  const manual = run(["build"], {
    stages: [{ id: "build", name: "Làm tay", state: "running", round: 0, manual: true, steps: [{ id: "a", state: "pending" }] }],
  });
  const view = await openGraph(page, { wfRuns: [manual], wfNodes: { "wr-1": graph([node("build", ".wait", "wait", "waiting")]) } });
  const box = await open(view, "build:.wait");
  await box.getByRole("textbox").fill("đã làm");
  await page.keyboard.press("Escape");
  await expect(box).toBeVisible();
  await box.getByRole("button", { name: "Đã xong" }).focus();
  await page.keyboard.press("Escape");
  await expect(box).toBeVisible();
  await box.getByRole("button", { name: "Đã xong" }).click();
  expect((await callsTo(page, "wfrun_stage_done")).map((c) => c.args)).toEqual([{ id: "wr-1", stage: "build", ok: true, note: "đã làm" }]);
});

const line = (seq: number, minute: number, type: string, data: Record<string, unknown>) => ({
  seq,
  ts: `2026-12-29T07:0${minute}:00.000Z`,
  day: "2026-12-29",
  type,
  data: { run: "wr-1", ...data },
});
const local = (page: Page, minute: number) => page.evaluate((m) => new Date(`2026-12-29T07:0${m}:00.000Z`).toLocaleString(), minute);

test("the history of a node says it began to wait to be tried again, on the line the host marks", async ({ page }) => {
  const step = (seq: number, retry?: object) => line(seq, seq, "wfrun.step", { stage: "build", step: "ui", at: "running", ...(retry && { retry }) });
  const view = await openGraph(page, {
    timeline: [step(1), step(2, { attempt: 2, after: "failed", wait: 30 }), step(3, { attempt: 3, after: "something else", wait: 30 })],
  });
  const box = await open(view, "build:ui");
  const rows = box.locator("section", { has: page.getByRole("heading", { name: "Lịch sử" }) }).getByRole("listitem");
  await expect(rows).toHaveText([`${await local(page, 1)}Đang chạy`, `${await local(page, 2)}Chờ thử lại (lần 2)`, `${await local(page, 3)}Đang chạy`]);
});

test("AC59: the history of a node, in the order of the log, read once for the run and then what came since", async ({ page }) => {
  const step = (seq: number, minute: number, state: string, name = "ui") => line(seq, minute, "wfrun.step", { stage: "build", step: name, at: state });
  const lines = [step(3, 2, "failed"), step(1, 1, "running"), step(2, 3, "running", "api"), line(4, 4, "wfrun.round", { stage: "build", at: "running" })];
  const view = await openGraph(page, { timeline: lines });
  await expect(view.getByTestId("run-node-build:ui")).toBeVisible();
  const logReads = async () => (await callsTo(page, "events_page")).map((c) => (c.args as { page: Record<string, unknown> }).page);
  expect(await logReads()).toEqual([]);
  let box = await open(view, "build:ui");
  const rows = () => box.locator("section", { has: page.getByRole("heading", { name: "Lịch sử" }) }).getByRole("listitem");
  await expect(rows()).toHaveText([`${await local(page, 1)}Đang chạy`, `${await local(page, 2)}Hỏng`]);
  expect(await logReads()).toEqual([{ kinds: ["wfrun."], search: "wr-1", limit: 1000 }]);
  box = await open(view, "build:.fix");
  await expect(rows()).toHaveCount(1);
  expect(await logReads()).toHaveLength(1);
  box = await open(view, "build:ui");
  await setFake(page, { timeline: [...lines, step(5, 5, "succeeded")] });
  await push(page, { hostId: "local", kind: "wfrun.updated", run: run(["build"]) });
  await expect(rows()).toHaveCount(3);
  await expect(rows().last()).toContainText("Xong");
  expect((await logReads()).at(-1)).toEqual({ kinds: ["wfrun."], search: "wr-1", limit: 1000, after: 4 });
});

test("AC28: with no line of the run left, the panel says so and the diagram still draws", async ({ page }) => {
  const view = await openGraph(page, { timeline: [] });
  const box = await open(view, "build:ui");
  await expect(box).toContainText("Nhật ký sự kiện của lần chạy này đã bị xóa; sơ đồ đọc từ trạng thái đã lưu.");
  await expect(box).toContainText("2 phút 11 giây");
  await expect(view.getByTestId("run-node-build:api")).toContainText("Đang chạy");
  await expect(await open(view, "build:.fork")).not.toContainText("Lịch sử");
});

test("AC60: the panel of a check: name, command, state, exit code, duration and kept output", async ({ page }) => {
  const checked = run(["build"]);
  Object.assign(checked.stages[0], { checks: [{ name: "test", state: "failed", id: "ck-1", exitCode: 1 }] });
  const view = await openGraph(page, {
    wfRuns: [checked],
    wfNodes: { "wr-1": graph([node("build", ".checks", "check", "failed", { checks: ["test"] })]) },
    checkRunsById: {
      "ck-1": {
        id: "ck-1",
        name: "test",
        command: "npm run test -- --ci",
        state: "failed",
        exitCode: 1,
        startedAt: "2026-12-29T07:00:00Z",
        endedAt: "2026-12-29T07:01:05Z",
        output: "1 failing",
      },
    },
  });
  const box = await open(view, "build:.checks");
  const row = box.getByTestId("stage-check-test");
  await expect(row).toContainText("Mã thoát 1");
  await expect(row).toContainText("npm run test -- --ci");
  await expect(row).toContainText("Thời lượng: 1 phút 5 giây");
  await expect(row).toContainText("1 failing");
  // nothing an agent wrote
  await expect(box.getByRole("heading", { name: /^Đầu (vào|ra)$/ })).toHaveCount(0);
});

test("AC26: the panel in English", async ({ page }) => {
  const view = await openRun(page, { wfTexts: { "wr-1": { "build:ui": UI } }, timeline: [] }, true);
  await view.getByRole("group", { name: "How the run is shown" }).getByRole("button", { name: "Diagram", exact: true }).click();
  const box = await open(view, "build:ui");
  for (const word of ["Started", "Ended", "Runs", "Inputs", "Outputs", "History", "See the whole prompt", "has been removed"])
    await expect(box).toContainText(word);
});

/** The stage the gate and the push of these tests belong to: one check the agent touched, one that ran unfenced. */
const warned = () => {
  const r = run(["build"]);
  Object.assign(r.stages[0], {
    checks: [
      { name: "test", state: "passed", flagged: ["package.json"] },
      { name: "lint", state: "passed", fenced: false },
    ],
  });
  return r;
};

for (const kind of ["approval", "push"] as const)
  test(`AC24: beside the buttons of ${kind === "push" ? "a push" : "an approval"} the panel shows the stage's checks and their warnings`, async ({ page }) => {
    const gate = kind === "push" ? stagePushGate({ run: "wr-1", stage: "build" }) : gateRow("gt-9");
    const view = await openGraph(page, {
      wfRuns: [warned()],
      wfNodes: { "wr-1": graph([node("build", ".g", kind, "waiting", { gate: { id: gate.id, askedAt: gate.askedAt } })]) },
      wfGates: [gate],
    });
    const box = await open(view, "build:.g");
    await expect(box.getByTestId("stage-check-test")).toContainText("Tác tử đã sửa package.json: nó quyết định kiểm tra chạy gì.");
    await expect(box.getByTestId("stage-check-lint")).toContainText("Không rào");
    // the warnings stand above what answers them
    const button = box.getByRole("button", { name: kind === "push" ? "Xem và duyệt push" : "Duyệt", exact: true });
    expect((await at(box.getByTestId("stage-check-lint"))).y).toBeLessThan((await at(button)).y);
  });

test("AC20: every read says it is one, and a button cannot ask twice", async ({ page }) => {
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": { state: "secrets_unread" } } } });
  const box = await open(view, "build:ui");
  const again = box.getByRole("button", { name: "Thử lại" });
  await setFake(page, { hostFault: { local: { host_wfrun_node_text: { delayMs: 800 } } } });
  await again.click();
  await expect(box).toContainText("Đang đọc…");
  await expect(again).toBeDisabled();
  // the button cannot hold the focus while it is off: the panel does, and Escape still closes it
  await expect(box).toBeFocused();
  await expect(again).toBeEnabled();
  await expect(box).not.toContainText("Đang đọc…");
  expect(await texts(page)).toHaveLength(2);
  await page.keyboard.press("Escape");
  await expect(panel(view)).toHaveCount(0);
});

const after = (state: string, more: Record<string, unknown> = {}) => ({
  "wr-1": { ...BUILD, nodes: BUILD.nodes.map((n) => (n.id === "build:ui" ? { ...n, state, ...more } : n)) },
});

test("AC21: a node with something new is read again, and the text of before does not stand meanwhile", async ({ page }) => {
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": UI } } });
  const box = await open(view, "build:ui");
  await expect(box.getByRole("group", { name: "Đầu ra" })).toBeVisible();
  await setFake(page, {
    wfNodes: after("running", { attempts: 3, tries: [tried("failed", 5000), tried("running", undefined, 3)] }),
    wfTexts: { "wr-1": { "build:ui": { state: "ok", execution: "ex-3", round: 0, attempt: 3, input: kept("Việc của lần 3") } } },
    hostFault: { local: { host_wfrun_node_text: { delayMs: 800 } } },
  });
  await push(page, { hostId: "local", kind: "wfrun.updated", run: run(["build"]) });
  await expect(box).toContainText("Đang đọc…");
  await expect(box.getByRole("group", { name: "Đầu ra" })).toHaveCount(0);
  await expect(box.getByRole("group", { name: "Đầu vào" })).toHaveText("Việc của lần 3");
  await expect(box).toContainText("Chưa có: nút đang chạy.");
  expect(await texts(page)).toHaveLength(2);
});

test("AC21: an answer that comes after a newer one is dropped", async ({ page }) => {
  const view = await openGraph(page, {
    wfTexts: { "wr-1": { "build:ui": UI } },
    hostFault: { local: { host_wfrun_node_text: { delayMs: 1200, error: { code: "internal", message: "muộn" } } } },
  } as never);
  const box = await open(view, "build:ui");
  await expect.poll(async () => (await texts(page)).length).toBe(1);
  await setFake(page, { hostFault: {}, wfNodes: after("failed") });
  await push(page, { hostId: "local", kind: "wfrun.updated", run: run(["build"]) });
  await expect(box.getByRole("group", { name: "Đầu vào" })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(box.getByRole("group", { name: "Đầu vào" })).toBeVisible();
  await expect(box).not.toContainText("muộn");
});

test("AC59: a long log is read one page further back", async ({ page }) => {
  const old = line(1, 1, "wfrun.step", { stage: "build", step: "ui", at: "running" });
  const rest = Array.from({ length: 1000 }, (_, i) => line(i + 2, 2, "wfrun.step", { stage: "build", step: "api", at: "running" }));
  const view = await openGraph(page, { timeline: [old, ...rest] });
  const box = await open(view, "build:ui");
  await expect(box).toContainText(await local(page, 1));
  expect((await callsTo(page, "events_page")).map((c) => (c.args as { page: unknown }).page)).toEqual([
    { kinds: ["wfrun."], search: "wr-1", limit: 1000 },
    { kinds: ["wfrun."], search: "wr-1", limit: 1000, before: 2 },
  ]);
});

test("AC24: a button that goes with its answer leaves the focus in the panel, and Escape still closes", async ({ page }) => {
  const view = await openGraph(page, { wfNodes: { "wr-1": GATED }, wfGates: [gateRow("gt-9")] });
  const box = await open(view, "build:.gate");
  await box.getByRole("button", { name: "Duyệt", exact: true }).focus();
  await page.keyboard.press("Enter");
  // the host's answer: the gate is decided, and its push event says so
  const done = { ...gateRow("gt-9"), state: "approved", decidedAt: "2026-12-29T07:01:00Z" };
  await setFake(page, { wfGates: [done] });
  await push(page, { hostId: "local", kind: "gate.decided", gate: done });
  await expect(box.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(view)).toHaveCount(0);
});

test("AC22: the whole prompt replaces its button, and the focus stays in the panel", async ({ page }) => {
  const view = await openGraph(page, { wfTexts: { "wr-1": { "build:ui": UI } } });
  const box = await open(view, "build:ui");
  await box.getByRole("button", { name: "Xem toàn bộ" }).focus();
  await page.keyboard.press("Enter");
  await expect(box.getByRole("button", { name: "Xem toàn bộ" })).toHaveCount(0);
  await expect(box).toBeFocused();
});

test("AC25: in the narrow form a diagram that could not be read anew says so over the panel", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  const view = await openGraph(page);
  const box = await open(view, "build:ui");
  await expect(box.getByRole("button", { name: "Về sơ đồ" })).toBeVisible();
  await setFake(page, { hostFault: { local: { host_wfrun_nodes: { error: { code: "internal", message: "đĩa" } } } } } as never);
  await push(page, { hostId: "local", kind: "wfrun.updated", run: run(["build"]) });
  await expect(view.getByTestId("run-graph-error")).toBeInViewport();
});

// React Flow hands itself to the page a moment after its nodes are there (a timer of its own): a busy machine gets a key in between.
test("AC20: Enter on a node as soon as it is drawn opens its panel", async ({ page }) => {
  const view = await openRun(page, {});
  await page.evaluate((id) => {
    const watch = new MutationObserver(() => {
      const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
      if (!node) return;
      watch.disconnect();
      node.focus();
      node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }, "build:ui");
  await pick(view, "Sơ đồ").click();
  await expect(panel(view)).toBeVisible();
});

for (const how of ["focused", "opened"] as const)
  test(`AC18: a node ${how} before React Flow is ready is in sight once it is`, async ({ page }) => {
    const { stages, graph: far } = long(8);
    const view = await openRun(page, { wfRuns: [run(stages)], wfNodes: { "wr-1": far } });
    // React Flow's own `setTimeout(…, 1)` comes late, as on a busy machine
    await page.evaluate(() => {
      const real = window.setTimeout.bind(window);
      window.setTimeout = ((f: TimerHandler, ms?: number, ...rest: unknown[]) => real(f, ms === 1 ? 700 : ms, ...rest)) as typeof window.setTimeout;
    });
    await pick(view, "Sơ đồ").click();
    const node = view.locator('.react-flow__node[data-id="s7:e"]');
    if (how === "focused") await node.focus();
    else await node.press("Enter");
    await expect.poll(() => inside(node, view.getByTestId("run-canvas"))).toBe(true);
  });
