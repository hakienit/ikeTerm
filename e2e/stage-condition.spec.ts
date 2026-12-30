import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, stagePushGate, type Fake } from "./mock";

// V5-6 (IKE-504): the condition of a stage on the page (docs/v5-run-canvas-spec.md, section 16: AC29, AC31, AC32, AC69 and P1). The mocked
// host answers in the shapes of 16.4; that it judges a condition, refuses one and counts the nodes are Rust's to test.

const ALWAYS = "Giai đoạn có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc thì luôn chạy.";
const COSTS = "Quy trình này sẽ không hiện trên bản ikeTerm cũ, và quy tắc đã duyệt cho nó phải duyệt lại.";
const OWN_REPORT = "Số lỗi và mức là do agent tự báo.";
const OLD = "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const PASSED_OVER = "Đã bỏ qua (điều kiện không đúng)";
const NOW = "2026-12-30T01:00:00Z";

// the editor

const role = (id: string, name: string) => ({ id, name, summary: "", instruction: "i", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] });
const step = (id: string, by = "dev") => ({ id, role: by, task: "{{task}}" });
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
const flow = (stages: object[]) => ({ id: "wf-1", name: "Ship", description: "", stages });
const PLAIN = [stage("s1", "Xây"), stage("s2", "Soát")];
const RAN = { fact: "stage", stage: "s1", is: "ran" };
const WITH = [PLAIN[0], stage("s2", "Soát", { condition: RAN })];
/** A host that takes a condition, and one of before this step. */
const NEW = { stageChecks: true, conditions: true };
const OLDER = { stageChecks: true };

async function openEditor(page: Page, stages: object[], fake: Record<string, unknown> = {}) {
  const framework = JSON.stringify({ version: 1, roles: [role("dev", "Dev"), role("rev", "Soát viên")], workflows: [flow(stages)], bindings: [] });
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "vi"));
  await installTauri(page, { framework, hostCopies: { local: { ...NEW } }, ...fake } as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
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
const when = (editor: Locator, n: number) => card(editor, n).getByRole("button", { name: "Chỉ chạy khi…" });
const save = (editor: Locator) => editor.getByRole("button", { name: "Lưu quy trình" });
const savedFlows = async (page: Page): Promise<any[]> => {
  const last = (await callsTo(page, "framework_save")).at(-1);
  return last ? JSON.parse(last.args.json as string).workflows : [];
};
const choose = async (page: Page, within: Locator, field: string, option: string) => {
  await within.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
};
const copy = (page: Page) => page.getByTestId("host-copy");
const put = (page: Page) => copy(page).getByRole("button", { name: "Lưu lên host" });
const ask = (page: Page) => page.getByTestId("host-copy-ask");
const yes = (page: Page) => page.getByTestId("host-copy-yes");
const puts = async (page: Page) => (await callsTo(page, "host_workflow_put")).map((c) => c.args as any);

test("AC29: a stage that ends in an approval, a push, a person or a required check says why it always runs, and has no field", async ({ page }) => {
  const editor = await openEditor(page, [
    PLAIN[0],
    stage("s2", "Duyệt", { gate: "Đi tiếp?" }),
    stage("s3", "Đẩy", { push: true }),
    stage("s4", "Tay", { mode: "manual" }),
    stage("s5", "Kiểm", { checks: ["lint"] }),
  ]);
  await expect(when(editor, 1)).toBeVisible();
  await expect(card(editor, 1)).not.toContainText(ALWAYS);
  for (const n of [2, 3, 4, 5]) {
    await expect(card(editor, n)).toContainText(ALWAYS);
    await expect(when(editor, n)).toHaveCount(0);
    await expect(card(editor, n).getByRole("combobox", { name: "Xét theo" })).toHaveCount(0);
  }
});

test("AC29: a condition chosen in the editor reaches the host after the question that says what it costs, which is asked once", async ({ page }) => {
  const editor = await openEditor(page, PLAIN);
  await when(editor, 2).click();
  await choose(page, card(editor, 2), "Xét theo", "Số lỗi agent báo");
  await expect(card(editor, 2)).toContainText(OWN_REPORT);
  await choose(page, card(editor, 2), "Mức lỗi", "chặn");
  await choose(page, card(editor, 2), "So với", "ít hơn");
  await card(editor, 2).getByRole("spinbutton", { name: "Số lỗi" }).fill("2");
  const chosen = { fact: "findings", stage: "s1", severity: "blocker", is: "less_than", n: 2 };
  await save(editor).click();
  await expect.poll(async () => (await savedFlows(page))[0]?.stages[1].condition).toEqual(chosen);
  // saving on this machine sends nothing to a host
  expect(await puts(page)).toEqual([]);

  await put(page).click();
  await expect(ask(page)).toContainText(COSTS);
  expect(await puts(page)).toEqual([]);
  await yes(page).click();
  await expect.poll(async () => (await puts(page)).length).toBe(1);
  expect((await puts(page))[0].args.workflow.stages[1].condition).toEqual(chosen);
  await expect(copy(page).getByRole("status")).toHaveText("Bản trên máy này giống bản này.");

  // the host's copy is a graph from now on: the next put does not say it again
  await card(editor, 2).getByRole("spinbutton", { name: "Số lỗi" }).fill("3");
  await save(editor).click();
  await put(page).click();
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).not.toContainText(COSTS);
});

test("AC29: a workflow with no condition is put as before, with no question about older versions and no new key", async ({ page }) => {
  await openEditor(page, PLAIN);
  await put(page).click();
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).not.toContainText(COSTS);
  await yes(page).click();
  await expect.poll(async () => (await puts(page)).length).toBe(1);
  expect((await puts(page))[0].args.workflow.stages.filter((s: any) => "condition" in s)).toEqual([]);
});

test("AC29: a host that takes no condition is offered none, and a workflow with one is not put there until it is removed", async ({ page }) => {
  const editor = await openEditor(page, WITH, { hostCopies: { local: { ...OLDER } } });
  await expect(card(editor, 1).getByRole("group", { name: "Điều kiện chạy" })).toHaveCount(0);
  await expect(when(editor, 2)).toHaveCount(0);
  await expect(card(editor, 2)).toContainText("Chỉ chạy khi giai đoạn Xây đã chạy.");
  await expect(copy(page)).toContainText(OLD);
  await expect(put(page)).toHaveCount(0);

  await card(editor, 2).getByRole("button", { name: "Bỏ điều kiện" }).click();
  await save(editor).click();
  await expect(put(page)).toBeEnabled();
  expect(await puts(page)).toEqual([]);
});

test("AC29: a condition of a stage that gets an approval stays in view, can only be taken away, and blocks the save until then", async ({ page }) => {
  const editor = await openEditor(page, WITH);
  await card(editor, 2).getByRole("textbox", { name: "Gate của giai đoạn 2" }).fill("Đi tiếp?");
  await expect(card(editor, 2)).toContainText(ALWAYS);
  await expect(card(editor, 2)).toContainText("Chỉ chạy khi giai đoạn Xây đã chạy.");
  await expect(card(editor, 2).getByRole("combobox", { name: "Xét theo" })).toHaveCount(0);
  await expect(save(editor)).toBeDisabled();
  await card(editor, 2).getByRole("button", { name: "Bỏ điều kiện" }).click();
  await save(editor).click();
  await expect.poll(async () => (await savedFlows(page))[0]?.stages[1].gate).toBe("Đi tiếp?");
  expect((await savedFlows(page))[0].stages[1]).not.toHaveProperty("condition");
});

test("16.8: a condition whose stage was moved after it, or deleted, is said with the stage's name, not repaired, and blocks the save", async ({ page }) => {
  const editor = await openEditor(page, WITH);
  await card(editor, 2).getByRole("button", { name: "Lên" }).click();
  await expect(editor.getByRole("listitem").filter({ hasText: /: Soát$/ })).toHaveText("Giai đoạn có điều kiện gọi tới giai đoạn không còn đứng trước: Soát");
  await expect(save(editor)).toBeDisabled();
  await card(editor, 2).getByRole("button", { name: "Xoá giai đoạn 2" }).click();
  await expect(editor.getByRole("listitem").filter({ hasText: /: Soát$/ })).toHaveText("Giai đoạn có điều kiện gọi tới giai đoạn đã xoá: Soát");
  // the condition is still there
  await expect(card(editor, 1).getByRole("combobox", { name: "Xét theo" })).toBeVisible();
  await expect(save(editor)).toBeDisabled();
});

test("AC29: a remote host that takes no condition is not put a workflow with one, though this machine takes them", async ({ page }) => {
  const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
  await openEditor(page, WITH, { hosts: [H1], hostCopies: { local: { ...NEW }, h1: { ...OLDER } } });
  await expect(put(page)).toBeEnabled();
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(copy(page)).toContainText(OLD);
  await expect(put(page)).toHaveCount(0);
  expect(await puts(page)).toEqual([]);
});

test("AC29: the conditions of a copied workflow name the stages and steps of the copy", async ({ page }) => {
  const editor = await openEditor(page, [
    stage("s1", "Xây", { steps: [step("p1"), step("p2", "rev")] }),
    stage("s2", "Soát", { condition: { fact: "findings", stage: "s1", step: "p2", severity: "low", is: "at_least", n: 1 } }),
    stage("s3", "Gửi", { condition: { fact: "stage", stage: "s2", is: "ran" } }),
  ]);
  await editor.getByRole("button", { name: "Nhân đôi" }).click();
  await expect.poll(async () => (await savedFlows(page)).length).toBe(2);
  const [one, two, three] = (await savedFlows(page)).find((w) => w.id !== "wf-1").stages;
  expect([one.id, two.id, three.id, one.steps[1].id].filter((id) => ["s1", "s2", "s3", "p2"].includes(id))).toEqual([]);
  expect([two.condition.stage, two.condition.step, three.condition.stage]).toEqual([one.id, one.steps[1].id, two.id]);
});

const tooMany = (n: number) => `Quy trình có ${n} nút. Điều kiện chỉ dùng được khi có tối đa 200 nút.`;

test("P1: over 200 nodes the editor names the number, and a workflow with a condition is not put", async ({ page }) => {
  await openEditor(page, WITH, { workflowNodes: 201 });
  await expect(copy(page)).toContainText(tooMany(201));
  await expect(put(page)).toBeDisabled();
  // what was counted is the workflow with its condition
  expect((await callsTo(page, "workflow_nodes")).at(-1)!.args.workflow).toMatchObject({ stages: [{}, { condition: RAN }] });
  expect(await puts(page)).toEqual([]);
});

test("P1: a condition added to a workflow over 200 nodes is said before it is saved", async ({ page }) => {
  const editor = await openEditor(page, PLAIN, { workflowNodes: 201 });
  await expect(editor).not.toContainText("200 nút");
  await when(editor, 2).click();
  await expect(
    editor
      .getByRole("status")
      .filter({ hasText: tooMany(201) })
      .first(),
  ).toBeVisible();
});

const notThere = "Máy này chưa có quy trình này.";

test("P1: at 200 nodes nothing is said and the workflow is put", async ({ page }) => {
  const editor = await openEditor(page, WITH, { workflowNodes: 200 });
  await expect.poll(async () => (await callsTo(page, "workflow_nodes")).length).toBeGreaterThan(0);
  await expect(copy(page).getByRole("status")).toHaveText(notThere);
  await expect(put(page)).toBeEnabled();
  await expect(editor).not.toContainText("200 nút");
});

test("P1: a workflow with no condition has no limit while the host holds it as a chain of stages", async ({ page }) => {
  const editor = await openEditor(page, PLAIN, { workflowNodes: 201 });
  // what the host holds says whether there is a limit at all
  await expect(copy(page).getByRole("status")).toHaveText(notThere);
  await expect(put(page)).toBeEnabled();
  await expect(editor).not.toContainText("200 nút");
});

test("P1: a workflow the host holds as a graph keeps the limit after its last condition goes", async ({ page }) => {
  // the host's copy still has the condition that this one lost
  await openEditor(page, PLAIN, { workflowNodes: 201, hostCopies: { local: { ...NEW, graph: true, workflows: { "wf-1": flow(WITH) } } } });
  await expect(copy(page)).toContainText("Quy trình có 201 nút. Trên host quy trình này là sơ đồ, chỉ lưu được tối đa 200 nút.");
  await expect(put(page)).toBeDisabled();
});

// the run

const runStage = (id: string, name: string, state = "succeeded", more: Record<string, unknown> = {}) => ({
  id,
  name,
  state,
  round: 0,
  manual: false,
  steps: [{ id: "a", role: "dev", state }],
  ...more,
});
const run = (stages: object[], more: Record<string, unknown> = {}) => ({
  id: "wr-1",
  workflowId: "wf",
  name: "Ship it",
  taskId: "tk-1",
  state: "done",
  ticket: "",
  createdAt: NOW,
  endedAt: NOW,
  decidedBy: "desktop",
  settings: { runtime: "claude" },
  trace: {},
  stages,
  ...more,
});
const node = (id: string, state = "succeeded", more: Record<string, unknown> = {}) => ({
  id: `${id}:a`,
  kind: "agent",
  stage: id,
  role: "dev",
  state,
  attempts: 0,
  ...more,
});
const graph = (nodes: ReturnType<typeof node>[], conditions?: object[], id = "wr-1") => ({
  run: id,
  roles: { dev: "Dev" },
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })),
  ...(conditions && { conditions }),
});

async function openRuns(page: Page, fake: Record<string, unknown>) {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [], ...fake } as unknown as Fake);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}
const diagram = (view: Locator) => view.getByRole("group", { name: "Cách xem lần chạy" }).getByRole("button", { name: "Sơ đồ", exact: true }).click();
const panel = (view: Locator) => view.getByTestId("run-node-panel");
const box = (view: Locator, id: string) => view.locator(`.react-flow__node[data-id="${id}"]`);
/** By keyboard: a node may be out of sight of the canvas, where a pointer cannot reach it. */
const open = async (view: Locator, id: string) => {
  await box(view, id).press("Enter");
  await expect(panel(view)).toBeVisible();
  return panel(view);
};

/** One run whose stages after the first each have a condition with what was read of it. */
async function openJudged(page: Page, judged: { id: string; condition: object; result?: object }[]) {
  const view = await openRuns(page, {
    wfRuns: [run([runStage("s0", "Xây"), ...judged.map((j) => runStage(j.id, `Đoạn ${j.id}`))])],
    wfNodes: {
      "wr-1": graph(
        [node("s0"), ...judged.map((j) => node(j.id))],
        judged.map((j) => ({ stage: j.id, condition: j.condition, ...(j.result && { result: j.result }) })),
      ),
    },
  });
  await diagram(view);
  return view;
}
const FINDINGS = { fact: "findings", stage: "s0", severity: "medium", is: "at_least", n: 2 };
const CHECK = { fact: "check", check: "lint", is: "passed" };

test("AC31: the panel of a node says its stage's condition, whether it held and what was read", async ({ page }) => {
  const view = await openJudged(page, [
    { id: "held", condition: FINDINGS, result: { holds: true, count: 2 } },
    { id: "zero", condition: FINDINGS, result: { holds: false, count: 0 } },
    { id: "stale", condition: CHECK, result: { holds: false, word: "content" } },
    { id: "ran", condition: { fact: "stage", stage: "s0", is: "ran" }, result: { holds: true, word: "ran" } },
    { id: "next", condition: CHECK },
  ]);
  let at = await open(view, "held:a");
  await expect(at).toContainText("Chỉ chạy khi Xây có ít nhất 2 lỗi do agent báo (vừa trở lên).");
  await expect(at.getByText("Đúng", { exact: true })).toBeVisible();
  await expect(at).toContainText("Đã đọc: 2 lỗi, agent tự báo");
  at = await open(view, "zero:a");
  await expect(at.getByText("Không đúng", { exact: true })).toBeVisible();
  await expect(at).toContainText("Đã đọc: 0 lỗi, agent tự báo");
  at = await open(view, "stale:a");
  await expect(at).toContainText("Chỉ chạy khi kiểm tra lint đang đạt.");
  await expect(at).toContainText("Đã đọc: mã đã đổi từ lần kiểm tra trước");
  at = await open(view, "ran:a");
  await expect(at).toContainText("Chỉ chạy khi giai đoạn Xây đã chạy.");
  await expect(at).toContainText("Đã đọc: giai đoạn được hỏi đã chạy");
  at = await open(view, "next:a");
  await expect(at.getByText("Chưa xét", { exact: true })).toBeVisible();
  await expect(at).not.toContainText("Đã đọc");
  // a node of a stage with no condition has no such part
  at = await open(view, "s0:a");
  await expect(at).not.toContainText("Điều kiện");
});

// the reasons of 16.9, by the host's word
const MISSING: [string, string][] = [
  ["never", "kiểm tra chưa chạy lần nào, hoặc không có trong danh sách"],
  ["approval", "danh sách kiểm tra chưa được duyệt hoặc duyệt không còn hiệu lực"],
  ["unreadable", "không đọc được danh sách kiểm tra"],
  ["command", "lệnh kiểm tra đã đổi từ lần chạy trước"],
  ["unmeasured", "không đo được nội dung thư mục"],
  ["refused", "host không chạy được kiểm tra"],
  ["stopped", "kiểm tra đã bị dừng"],
  ["lost", "kiểm tra bị mất liên lạc"],
  ["waiting", "kiểm tra chưa xong"],
  ["running", "kiểm tra chưa xong"],
  ["passed_over", "giai đoạn được hỏi đã bị bỏ qua"],
  ["no_answer", "có bước không trả lời"],
  ["unfit", "có câu trả lời không đúng dạng"],
  ["a_word_of_a_newer_host", "a_word_of_a_newer_host"],
];

test("AC31: a condition with nothing to judge says why and that the stage ran, never that it held and never a count", async ({ page }) => {
  const view = await openJudged(
    page,
    MISSING.map(([word]) => ({
      id: word,
      condition: ["passed_over", "no_answer", "unfit"].includes(word) ? FINDINGS : CHECK,
      result: { holds: true, word, missing: true },
    })),
  );
  for (const [word, why] of MISSING) {
    const at = await open(view, `${word}:a`);
    await expect(at).toContainText(`Không có số liệu để xét (${why}), nên giai đoạn vẫn chạy.`);
    await expect(at.getByText("Đúng", { exact: true })).toHaveCount(0);
    await expect(at.getByText("Không đúng", { exact: true })).toHaveCount(0);
    await expect(at).not.toContainText("Đã đọc");
    await expect(at).not.toContainText("0 lỗi");
  }
});

// with the host's own note, on the stage and on its step, as `wfstage_condition` writes it
const NOTE = "the condition is not true";
const PASSED = runStage("review", "Soát mã", "skipped", { passedOver: true, note: NOTE, steps: [{ id: "a", role: "dev", state: "skipped", note: NOTE }] });
const AFTER_FAILURE = runStage("after", "Gửi", "skipped");

test("AC32: a passed-over stage reads as skipped by its condition, and one skipped after a failure does not", async ({ page }) => {
  const view = await openRuns(page, {
    wfRuns: [run([runStage("build", "Xây"), PASSED, runStage("ship", "Đẩy", "failed"), AFTER_FAILURE], { state: "failed" })],
    wfNodes: {
      "wr-1": graph(
        [node("build"), node("review", "skipped", { why: "condition" }), node("ship", "failed"), node("after", "skipped", { why: "before" })],
        [{ stage: "review", condition: CHECK, result: { holds: false, word: "failed" } }],
      ),
    },
    wfTexts: { "wr-1": { "review:a": { state: "ok", note: { text: NOTE } } } },
  });
  await expect(view.getByTestId("run-stage-review")).toContainText(PASSED_OVER);
  await expect(view.getByTestId("run-stage-review")).not.toContainText(NOTE);
  // a passed-over stage counts as done (16.3, 16.6): it and the one that succeeded, of the four
  await expect(view.getByTestId("run-wr-1")).toContainText("2/4");
  await expect(view.getByTestId("run-stage-after")).toContainText("Đã bỏ qua");
  await expect(view.getByTestId("run-stage-after")).not.toContainText("điều kiện");

  await diagram(view);
  await expect(box(view, "review:a")).toContainText("Điều kiện không đúng.");
  await expect(box(view, "after:a")).toContainText("Đã bỏ qua");
  await expect(box(view, "after:a")).not.toContainText("Điều kiện");
  const at = await open(view, "review:a");
  await expect(at).toContainText("Điều kiện không đúng.");
  await expect(at).toContainText("Đã đọc: kiểm tra không đạt");
  await expect.poll(async () => (await callsTo(page, "host_wfrun_node_text")).length).toBeGreaterThan(0);
  await expect(at).not.toContainText("Đang đọc…");
  await expect(at).not.toContainText("Ghi chú");
  await expect(at).not.toContainText(NOTE);
});

test("AC32: the comparison of two runs says which run passed the stage over, and gives that run no figure for it", async ({ page }) => {
  const nothing = { blocker: 0, high: 0, medium: 0, low: 0 };
  const view = await openRuns(page, {
    wfRuns: [run([PASSED]), run([AFTER_FAILURE], { id: "wr-2", createdAt: "2026-12-29T01:00:00Z", state: "failed" })],
    wfNodes: {
      "wr-1": graph([node("review", "skipped", { why: "condition" })]),
      "wr-2": graph([node("review", "skipped", { why: "before" })], undefined, "wr-2"),
    },
    wfCompare: { "wr-2": { changed: false, findings: nothing, withFindings: nothing } },
  });
  await view.getByRole("button", { name: "So sánh với…" }).click();
  await view.getByRole("combobox", { name: "So sánh với…" }).click();
  await page.getByRole("option").first().click();
  const cells = view.locator('tr[data-node="review:a"]').getByRole("cell");
  await expect(cells.nth(0)).toContainText(PASSED_OVER);
  await expect(cells.nth(1)).toContainText("Đã bỏ qua");
  await expect(cells.nth(1)).not.toContainText("điều kiện");
  await expect(cells.nth(0)).not.toContainText("$0");
  await expect(cells.nth(1)).not.toContainText("$0");
});

// one passed over by a number of findings the agents gave themselves, one not
const NAMES = [{ name: "Soát mã", reported: true }, { name: "Quét bảo mật" }];
const LINES = ["Đã bỏ qua: Soát mã (điều kiện không đúng, theo số lỗi agent tự báo)", "Đã bỏ qua: Quét bảo mật (điều kiện không đúng)"];
const gate = (more: Record<string, unknown> = {}) => ({
  id: "gt-9",
  taskId: "tk-1",
  run: "wr-1",
  stage: "build",
  kind: "stage",
  state: "pending",
  execution: null,
  createdAt: NOW,
  decidedAt: null,
  decidedBy: null,
  label: "Duyệt bản dựng",
  ...more,
});
const waiting = run([runStage("build", "Xây", "running")], { state: "running", endedAt: undefined });
const GATED = graph([node("build", "waiting", { id: "build:.gate", kind: "approval", gate: { id: "gt-9", askedAt: NOW } })]);
const said = (at: Locator) => at.getByTestId("gate-passed-over");

test("AC69: an approval names each passed-over stage, in the list and in the panel of the diagram", async ({ page }) => {
  const view = await openRuns(page, { wfRuns: [waiting], wfNodes: { "wr-1": GATED }, wfGates: [gate({ passedOver: NAMES })] });
  await expect(said(view.getByTestId("run-stage-build"))).toHaveText(LINES);
  await diagram(view);
  const at = await open(view, "build:.gate");
  await expect(said(at)).toHaveText(LINES);
  await expect(at.getByRole("button", { name: "Duyệt", exact: true })).toBeVisible();
});

test("AC69: an approval before which nothing was passed over says nothing about it", async ({ page }) => {
  const view = await openRuns(page, { wfRuns: [waiting], wfGates: [gate()] });
  await expect(view.getByTestId("run-stage-build").getByRole("button", { name: "Duyệt", exact: true })).toBeVisible();
  await expect(view).not.toContainText("điều kiện không đúng");
});

test("AC69: the dialog of a push approval names each passed-over stage", async ({ page }) => {
  const push = stagePushGate({ run: "wr-1", stage: "build", passedOver: NAMES });
  const view = await openRuns(page, { wfRuns: [waiting], wfGates: [push] });
  await view.getByRole("button", { name: "Xem và duyệt push" }).click();
  await expect(said(page.getByTestId("push-gate-dialog"))).toHaveText(LINES);
});

test("AC69: the approval of a step's result, in the list of Lượt giao, names each passed-over stage", async ({ page }) => {
  await installTauri(page, {
    hostWorkflows: true,
    hostTasks: [{ id: "tk-1", title: "Local task", prompt: "Prompt", createdBy: "desktop", createdAt: NOW, updatedAt: NOW, observed: "running" }],
    wfGates: [gate({ kind: "after_result", passedOver: NAMES })],
  } as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await expect(said(page.getByTestId("host-gate-gt-9"))).toHaveText(LINES);
});

test("IKE-507: the engine's fixed notes are said in the page's language, any other note as it came", async ({ page }) => {
  const stages = [
    runStage("build", "Xây", "failed", {
      note: "3 blocker or high findings are left after 2 rounds of fixes",
      steps: [{ id: "a", role: "dev", state: "failed", note: "the step gave no answer" }],
    }),
    runStage("ship", "Đẩy", "skipped", {
      note: "an earlier stage did not go through",
      steps: [{ id: "a", role: "dev", state: "skipped", note: "xem /tmp/a.mp4" }],
    }),
    // a person's own words on a manual stage, that begin as a note of the engine does
    runStage("sign", "Ký", "failed", {
      manual: true,
      note: "the fixer: forgot tests",
      steps: [{ id: "a", role: "dev", state: "failed", note: "the fixer: forgot tests" }],
    }),
  ];
  const view = await openRuns(page, {
    wfRuns: [run(stages, { state: "failed" })],
    wfNodes: { "wr-1": graph([node("build", "failed"), node("ship", "skipped", { why: "before" }), node("sign", "failed", { kind: "wait" })]) },
    wfTexts: {
      "wr-1": {
        "build:a": { state: "ok", note: { text: "the host restarted" } },
        "ship:a": { state: "ok", note: { text: "an earlier stage did not go through" } },
        "sign:a": { state: "ok", note: { text: "the fixer: forgot tests" } },
      },
    },
  });
  const build = view.getByTestId("run-stage-build");
  await expect(build).toContainText("Bước không trả lời.");
  await expect(build).toContainText("Còn 3 lỗi chặn hoặc cao sau 2 vòng sửa.");
  await expect(build).not.toContainText("blocker");
  const ship = view.getByTestId("run-stage-ship");
  await expect(ship).toContainText("Một giai đoạn trước đó không xong.");
  await expect(ship).toContainText("xem /tmp/a.mp4");
  await expect(view.getByTestId("run-stage-sign")).toContainText("the fixer: forgot tests");
  await expect(view.getByTestId("run-stage-sign")).not.toContainText("Người sửa");
  await diagram(view);
  const at = await open(view, "build:a");
  await expect(at.getByRole("group", { name: "Ghi chú" })).toHaveText("Host đã khởi động lại.");
  // a node whose reason stands above has no note that says it again
  const after = await open(view, "ship:a");
  await expect(after).toContainText("Một bước trước đó không xong.");
  await expect.poll(async () => (await callsTo(page, "host_wfrun_node_text")).map((c) => c.args.node)).toContain("ship:a");
  await expect(after).not.toContainText("Đang đọc…");
  await expect(after).not.toContainText("Ghi chú");
  const sign = await open(view, "sign:a");
  await expect(sign.getByRole("group", { name: "Ghi chú" })).toHaveText("the fixer: forgot tests");
});
