import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// V5-7 (IKE-506): the retry policy of a step on the page (docs/v5-run-canvas-spec.md, section 17: AC29, AC39, AC43, AC52 and P1). The mocked host
// answers in the shapes of 17.8; that it tries a step again, refuses a policy and counts the nodes are Rust's to test.

const HINT =
  "Mỗi lần thử lại chạy lại cả bước với giới hạn như cũ, nên bước có thể tốn gấp 2. Thư mục giữ nguyên như lần trước để lại. Khi bước hỏng, ikeTerm tắt agent và mọi chương trình nó mở ra rồi mới thử lại; việc agent đã giao cho chương trình chạy sẵn (máy chủ build, tmux, dịch vụ) thì không tính. Không chắc đã tắt hết thì không thử lại.";
const CANNOT = "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng.";
const COSTS = "Quy trình này sẽ không hiện trên bản ikeTerm cũ, và quy tắc đã duyệt cho nó phải duyệt lại.";
const MANUAL = "Giai đoạn chờ người không tự thử lại.";

const role = { id: "dev", name: "Dev", summary: "", instruction: "i", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] };
const step = (id: string, retry?: object) => ({ id, role: "dev", task: "{{task}}", ...(retry && { retry }) });
const stage = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id,
  name,
  arrangement: "sequence",
  mode: "auto",
  steps: [step(`${id}-a`)],
  fixLoop: null,
  gate: "",
  ...more,
});
const flow = (stages: object[], id = "wf-1", name = "Ship") => ({ id, name, description: "", stages });
const PLAIN = [stage("s1", "Xây"), stage("s2", "Soát")];
const POLICY = { extra: 2, wait: 45 };
const WITH = [PLAIN[0], stage("s2", "Soát", { steps: [step("s2-a", POLICY)] })];
/** A host that tries a step again, and one of before this step. */
const NEW = { stageChecks: true, conditions: true, retries: true };
const OLDER = { stageChecks: true, conditions: true };

const framework = (...workflows: object[]) => JSON.stringify({ version: 1, roles: [role], workflows, bindings: [] });

async function open(page: Page, fake: Record<string, unknown>) {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "vi"));
  await installTauri(page, fake as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

async function openEditor(page: Page, stages: object[], fake: Record<string, unknown> = {}) {
  await open(page, { framework: framework(flow(stages)), hostCopies: { local: { ...NEW } }, ...fake });
  await page.getByRole("button", { name: "Cài đặt" }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: "Phần của Framework" })
    .getByRole("button", { name: /^Quy trình/ })
    .click();
  const editor = page.getByRole("region", { name: "Ship", exact: true });
  await expect(editor).toBeVisible();
  return editor;
}
const card = (editor: Locator, n: number) => editor.getByRole("group", { name: `Giai đoạn ${n}`, exact: true });
const policy = (editor: Locator, n: number) => card(editor, n).getByRole("group", { name: "Khi bước 1 hỏng" });
const again = (editor: Locator, n: number) => card(editor, n).getByRole("button", { name: "Tự thử lại", exact: true });
const wait = (editor: Locator, n: number) => policy(editor, n).getByRole("spinbutton", { name: "Số giây chờ" });
const save = (editor: Locator) => editor.getByRole("button", { name: "Lưu quy trình" });
const savedSteps = async (page: Page): Promise<any[]> => {
  const last = (await callsTo(page, "framework_save")).at(-1);
  return last ? JSON.parse(last.args.json as string).workflows[0].stages.map((s: any) => s.steps[0]) : [];
};
const copy = (page: Page) => page.getByTestId("host-copy");
const put = (page: Page) => copy(page).getByRole("button", { name: "Lưu lên host" });
const ask = (page: Page) => page.getByTestId("host-copy-ask");
const yes = (page: Page) => page.getByTestId("host-copy-yes");
const puts = async (page: Page) => (await callsTo(page, "host_workflow_put")).map((c) => c.args as any);
/** Why no step offers to be tried again, said once for the workflow. */
const why = (editor: Locator) => editor.getByTestId("retries-off");

test("AC39: a policy chosen in the editor reaches the host after the question of AC29, asked once", async ({ page }) => {
  const editor = await openEditor(page, PLAIN);
  await expect(policy(editor, 2).getByRole("button", { name: "Dừng lần chạy" })).toHaveAttribute("aria-pressed", "true");
  await again(editor, 2).click();
  // 30 seconds offered, one more time, and what it costs and ends said
  await expect(wait(editor, 2)).toHaveValue("30");
  await expect(policy(editor, 2).getByText(HINT)).toBeVisible();
  await policy(editor, 2).getByRole("combobox", { name: "Số lần thử lại" }).click();
  await expect(page.getByRole("option")).toHaveText(["1 lần nữa", "2 lần nữa", "3 lần nữa"]);
  await page.getByRole("option", { name: "3 lần nữa" }).click();
  await expect(policy(editor, 2)).toContainText("tốn gấp 4.");
  await save(editor).click();
  await expect.poll(async () => (await savedSteps(page))[1]?.retry).toEqual({ extra: 3, wait: 30 });
  expect((await savedSteps(page))[0]).not.toHaveProperty("retry");
  expect(await puts(page)).toEqual([]);

  await put(page).click();
  await expect(ask(page)).toContainText(COSTS);
  await yes(page).click();
  await expect.poll(async () => (await puts(page)).length).toBe(1);
  expect((await puts(page))[0].args.workflow.stages[1].steps[0].retry).toEqual({ extra: 3, wait: 30 });
  await expect(copy(page).getByRole("status")).toHaveText("Bản trên máy này giống bản này.");

  await wait(editor, 2).fill("60");
  await save(editor).click();
  await put(page).click();
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).not.toContainText(COSTS);
});

test("AC39: a wait outside 0 to 600 seconds is refused with the limit in the sentence", async ({ page }) => {
  const editor = await openEditor(page, PLAIN);
  await again(editor, 2).click();
  const refused = editor.getByRole("listitem").filter({ hasText: "Thời gian chờ trước khi thử lại từ 0 đến 600 giây: Soát" });
  for (const bad of ["601", "-1", ""]) {
    await wait(editor, 2).fill(bad);
    await expect(refused).toBeVisible();
    await expect(save(editor)).toBeDisabled();
  }
  for (const good of ["0", "600"]) {
    await wait(editor, 2).fill(good);
    await expect(refused).toHaveCount(0);
    await expect(save(editor)).toBeEnabled();
  }
  await policy(editor, 2).getByRole("button", { name: "Dừng lần chạy" }).click();
  await expect(wait(editor, 2)).toHaveCount(0);
});

test("AC39: a workflow with no policy is put as before, with no question about older versions and no new key", async ({ page }) => {
  await openEditor(page, PLAIN);
  await put(page).click();
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).not.toContainText(COSTS);
  await yes(page).click();
  await expect.poll(async () => (await puts(page)).length).toBe(1);
  expect((await puts(page))[0].args.workflow.stages.flatMap((s: any) => s.steps).filter((p: any) => "retry" in p)).toEqual([]);
});

test("AC39: a host that tries no step again is offered none, and a workflow with a policy is not put there until it is removed", async ({ page }) => {
  const editor = await openEditor(page, WITH, { hostCopies: { local: { ...OLDER } } });
  // a step with no policy shows what it showed before
  await expect(policy(editor, 1)).toHaveCount(0);
  await expect(card(editor, 1)).not.toContainText("thử lại");
  await expect(why(editor)).toHaveText(CANNOT);
  await expect(again(editor, 2)).toHaveCount(0);
  await expect(policy(editor, 2)).toContainText("Tự thử lại 2 lần nữa, chờ 45 giây.");
  await expect(card(editor, 2)).not.toContainText(CANNOT);
  await expect(copy(page)).toContainText(CANNOT);
  await expect(put(page)).toHaveCount(0);

  await policy(editor, 2).getByRole("button", { name: "Bỏ tự thử lại" }).press("Enter");
  await expect(card(editor, 2).getByRole("textbox", { name: "Việc của bước 1" })).toBeFocused();
  await expect(policy(editor, 2)).toHaveCount(0);
  await save(editor).click();
  await expect(put(page)).toBeEnabled();
  expect(await puts(page)).toEqual([]);
});

test("17.9: a host that tries no step again is said once for the workflow, in the form and in the diagram", async ({ page }) => {
  const editor = await openEditor(page, PLAIN, { hostCopies: { local: { ...OLDER } } });
  await expect(why(editor)).toHaveText(CANNOT);
  await expect(editor.getByText(CANNOT)).toHaveCount(1);
  await editor.getByRole("button", { name: "Sơ đồ", exact: true }).click();
  await expect(why(editor)).toHaveText(CANNOT);
  await expect(editor.getByText(CANNOT)).toHaveCount(1);
});

test("17.9: nothing is said of retries where no stage could have a policy, or the host takes them", async ({ page }) => {
  const editor = await openEditor(page, [stage("s1", "Tay", { mode: "manual" })], { hostCopies: { local: { ...OLDER } } });
  await expect(card(editor, 1)).toBeVisible();
  await expect(put(page)).toBeVisible();
  await expect(why(editor)).toHaveCount(0);
  await card(editor, 1).getByRole("button", { name: "Tự động" }).click();
  await expect(why(editor)).toHaveText(CANNOT);
});

test("17.9: a host that cannot be read says so in the host line, not as a reason above the steps", async ({ page }) => {
  const editor = await openEditor(page, PLAIN, { hostCopies: { local: { ...OLDER, fail: { code: "no_host", message: "no answer" } } } });
  await expect(copy(page)).toContainText("Host chưa sẵn sàng.");
  await expect(why(editor)).toHaveCount(0);
  await expect(again(editor, 1)).toHaveCount(0);
});

test("AC39: a remote host that tries no step again is not put a workflow with a policy, though this machine takes it", async ({ page }) => {
  const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
  const editor = await openEditor(page, WITH, { hosts: [H1], hostCopies: { local: { ...NEW }, h1: { ...OLDER } } });
  await expect(put(page)).toBeEnabled();
  await expect(why(editor)).toHaveCount(0);
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(copy(page)).toContainText(CANNOT);
  await expect(put(page)).toHaveCount(0);
});

test("AC51: a stage that waits for a person says it tries nothing again, and keeps a policy only to have it removed", async ({ page }) => {
  const editor = await openEditor(page, [
    PLAIN[0],
    stage("s2", "Tay", { mode: "manual", steps: [step("s2-a", POLICY)] }),
    stage("s3", "Xem", { mode: "manual" }),
  ]);
  await expect(card(editor, 3).getByText(MANUAL)).toBeVisible();
  await expect(policy(editor, 3)).toHaveCount(0);
  await expect(card(editor, 2).getByText(MANUAL)).toBeVisible();
  await expect(again(editor, 2)).toHaveCount(0);
  await expect(editor.getByRole("listitem").filter({ hasText: "Giai đoạn chờ người không tự thử lại: Tay" })).toBeVisible();
  await expect(save(editor)).toBeDisabled();
  await policy(editor, 2).getByRole("button", { name: "Bỏ tự thử lại" }).click();
  await expect(save(editor)).toBeEnabled();
});

test("P1: over 200 nodes the editor names the number, and a workflow with a policy is not put", async ({ page }) => {
  await openEditor(page, WITH, { workflowNodes: 201 });
  await expect(copy(page)).toContainText("Quy trình có 201 nút. Tự thử lại chỉ dùng được khi có tối đa 200 nút.");
  await expect(put(page)).toBeDisabled();
  // what was counted is the workflow with its policy
  expect((await callsTo(page, "workflow_nodes")).at(-1)!.args.workflow).toMatchObject({ stages: [{}, { steps: [{ retry: POLICY }] }] });
});

test("17.9: the run dialog says a Claude tab does not try a failed step again", async ({ page }) => {
  const editor = await openEditor(page, WITH);
  await editor.getByRole("button", { name: "Chạy…" }).click();
  await expect(page.getByRole("dialog").getByRole("note").filter({ hasText: "Tab Claude" })).toHaveText(
    "Tab Claude không tự thử lại bước hỏng. Muốn tự thử lại, hãy chạy trên host.",
  );
});

test("17.9: the first hand-over of the Framework leaves a workflow with a policy here, and says so", async ({ page }) => {
  await open(page, { hostWorkflows: true, wfWorkflows: [], framework: framework(flow(PLAIN, "wf-2", "Plain"), flow(WITH)), hostCopies: { local: { ...NEW } } });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  await expect(page.getByTestId("workflow-runs").getByRole("alert")).toContainText(
    'Chưa chuyển lên host vì có tự thử lại: Ship. Dùng "Lưu lên host" ở từng quy trình.',
  );
  expect((await callsTo(page, "framework_import")).map((c) => (c.args as any).import.workflows.map((w: any) => w.id))).toEqual([["wf-2"]]);
});

// the run

const NOW = "2026-12-30T01:00:00Z";
const later = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
const waiting = (seconds: number, more: Record<string, unknown> = {}) => ({ attempt: 2, after: "failed", at: later(seconds), wait: 45, ...more });
const attempt = { execution: "e1", round: 0, attempt: 1, outcome: "failed", startedAt: NOW, endedAt: later(5), ms: 5000, costUsd: 0.42, turns: 3 };

async function openRun(page: Page, retry: object) {
  const stages = [{ id: "s1", name: "Soát", state: "running", round: 0, manual: false, steps: [{ id: "a", role: "dev", state: "running", retry }] }];
  const run = {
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
  };
  const node = { id: "s1:a", kind: "agent", stage: "s1", role: "dev", state: "retry", retry, attempts: 1, max: 3, tries: [attempt] };
  await page.clock.install({ time: new Date(NOW) });
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await open(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [run],
    wfNodes: { "wr-1": { run: "wr-1", roles: { dev: "Dev" }, nodes: [node], edges: [] } },
  });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}
const diagram = (view: Locator) => view.getByRole("group", { name: "Cách xem lần chạy" }).getByRole("button", { name: "Sơ đồ", exact: true }).click();

test("AC43: while a step waits the list and the node say so with the time left, and the run stays running", async ({ page }) => {
  const view = await openRun(page, waiting(45));
  const stage = view.getByTestId("run-stage-s1");
  await expect(stage).toContainText(/Chờ thử lại · còn 00:[34]\d/);
  await expect(stage.getByText("Đang chạy", { exact: true })).toBeVisible();
  await diagram(view);
  const node = view.locator('.react-flow__node[data-id="s1:a"]');
  await expect(node).toContainText("Chờ thử lại");
  await expect(node).toContainText(/Lần 1\/3 · còn 00:[34]\d/);
  // it counts by itself, and once the time is over it only waits for a place
  await page.clock.fastForward(20_000);
  await expect(node).toContainText(/còn 00:[012]\d/);
  await page.clock.fastForward(40_000);
  await expect(node).toContainText("chờ tới lượt");
  await expect(node).not.toContainText("còn");
});

test("AC43: a clock behind the host's never shows more than the policy's wait", async ({ page }) => {
  const view = await openRun(page, waiting(3600));
  await expect(view.getByTestId("run-stage-s1")).toContainText("còn 00:45");
});

test("AC52: the panel says which lần chạy comes and why, its wait, and the cost of each and of the node", async ({ page }) => {
  const view = await openRun(page, waiting(45, { after: "lost" }));
  await diagram(view);
  await view.locator('.react-flow__node[data-id="s1:a"]').press("Enter");
  const panel = view.getByTestId("run-node-panel");
  await expect(panel).toContainText("Tự thử lại lần 2 sau khi mất liên lạc");
  await expect(panel).toContainText(/còn 00:[34]\d/);
  await expect(panel).toContainText("Lần 1");
  // once for the lần chạy, once for the node
  await expect(panel.getByText(/0[.,]42/)).toHaveCount(2);
});
