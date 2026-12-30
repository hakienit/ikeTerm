import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// V4-5 / F3: "Cần kiểm tra đạt" of a stage and "Lưu lên host" (docs/v4-quality-gates-spec.md AC38, 13.1, 13.6, 13.7, 15.1).
// The mock stores what the test writes and what is put; what the host checks is Rust's to test.

// a host that takes stage checks (`workflow.checks`)
const NEW = { stageChecks: true };
const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
const OLD = "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const HIDDEN = "Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay.";
const UNDER = "Repo của lần chạy phải có kiểm tra cùng tên đã duyệt, nếu không giai đoạn thất bại.";
const LAST = "Quy tắc tự động đang dùng quy trình này phải được duyệt lại. Lần chạy đang đi giữ bản cũ.";

const role = (id: string, name: string) => ({ id, name, summary: "", instruction: "i", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] });
const stage = (checks?: string[]) => ({
  id: "s1",
  name: "Build",
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: "p1", role: "dev", task: "{{task}}" }],
  fixLoop: null,
  gate: "",
  ...(checks && { checks }),
});
const flow = (checks?: string[]) => ({ id: "wf-1", name: "Ship", description: "", stages: [stage(checks)] });
const framework = (checks?: string[]) => JSON.stringify({ version: 1, roles: [role("dev", "Dev")], workflows: [flow(checks)], bindings: [] });
/** The workflow as the Desktop sends it, so a host that holds it reads "giống". */
const held = (checks?: string[]) => flow(checks);
const lists = { local: { canFence: true, lists: [{ id: "cl-1", repo: "/r/app", checks: [{ name: "typecheck" }, { name: "lint" }], state: "approved" }] } };

async function start(page: Page, fake: Record<string, unknown>, lang: "vi" | "en" = "vi") {
  await page.addInitScript((l) => localStorage.setItem("iketerm.lang", l), lang);
  await installTauri(page, { framework: framework(), checkLists: lists, ...fake } as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
async function toEditor(page: Page, lang: "vi" | "en" = "vi") {
  const w = lang === "vi" ? ["Cài đặt", "Mục cài đặt", "Phần của Framework", "Quy trình"] : ["Settings", "Settings sections", "Framework part", "Workflow"];
  await page.getByRole("button", { name: w[0] }).click();
  await page.getByRole("navigation", { name: w[1] }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: w[2] })
    .getByRole("button", { name: new RegExp(`^${w[3]}`) })
    .click();
  const editor = page.getByRole("region", { name: "Ship", exact: true });
  await expect(editor).toBeVisible();
  return editor;
}
async function open(page: Page, fake: Record<string, unknown>, lang: "vi" | "en" = "vi") {
  await start(page, fake, lang);
  return toEditor(page, lang);
}
async function runs(page: Page) {
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  return page.getByTestId("workflow-runs");
}
const checksOf = (page: Page) => page.getByRole("group", { name: "Cần kiểm tra đạt" });
const nameField = (page: Page) => page.getByRole("textbox", { name: "Tên kiểm tra cần đạt" });
const chip = (page: Page, name: string) => page.getByRole("button", { name: `Bỏ kiểm tra ${name}`, exact: true });
const copy = (page: Page) => page.getByTestId("host-copy");
const line = (page: Page) => copy(page).getByRole("status");
const put = (page: Page) => copy(page).getByRole("button", { name: "Lưu lên host" });
const ask = (page: Page) => page.getByTestId("host-copy-ask");
const yes = (page: Page) => page.getByTestId("host-copy-yes");
const puts = async (page: Page) => (await callsTo(page, "host_workflow_put")).map((c) => c.args as any);
const saved = async (page: Page) => JSON.parse((await callsTo(page, "framework_save")).at(-1)!.args.json as string).workflows[0].stages[0];
const host = (page: Page, id: string, patch: Record<string, unknown>) =>
  page.evaluate(([i, p]) => void Object.assign((window as any).__fake.state.hostCopies[i as string], p), [id, patch] as const);

test("AC38: names are typed or picked from this machine's lists, removed by keyboard, and a stage without any keeps no key", async ({ page }) => {
  const editor = await open(page, { hostCopies: { local: { ...NEW } } });
  await expect(checksOf(page)).toContainText(UNDER);
  await nameField(page).fill("test");
  await nameField(page).press("Enter");
  await expect(chip(page, "test")).toBeVisible();
  await expect(nameField(page)).toHaveValue("");
  await expect(nameField(page)).toBeFocused();
  await page.getByRole("button", { name: "Thêm kiểm tra lint" }).click();
  await expect(page.getByRole("button", { name: "Thêm kiểm tra lint" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Thêm kiểm tra typecheck" })).toBeVisible();
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => (await saved(page)).checks).toEqual(["test", "lint"]);

  await chip(page, "test").press("Enter");
  await expect(nameField(page)).toBeFocused();
  await chip(page, "lint").press("Enter");
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => "checks" in (await saved(page))).toBe(false);
});

test("AC38: a name the host would refuse is refused here: hidden, twice, too long", async ({ page }) => {
  await open(page, { hostCopies: { local: { ...NEW } } });
  await nameField(page).fill("test");
  await nameField(page).press("Enter");
  for (const [typed, said] of [
    ["te\u200bst", HIDDEN],
    ["a\u00a0b", HIDDEN],
    ["TEST", "Hai kiểm tra trùng tên."],
    ["x".repeat(41), "Tên dài tối đa 40 ký tự."],
  ]) {
    await nameField(page).fill(typed);
    await expect(checksOf(page)).toContainText(said);
    await expect(checksOf(page).getByRole("button", { name: "Thêm kiểm tra", exact: true })).toBeDisabled();
    await nameField(page).press("Enter");
  }
  await expect(page.getByRole("button", { name: /^Bỏ kiểm tra/ })).toHaveCount(1);
});

test("AC38: the diagram edits the same field", async ({ page }) => {
  const editor = await open(page, { hostCopies: { local: { ...NEW } }, framework: framework(["test"]) });
  await editor.getByRole("button", { name: "Sơ đồ" }).click();
  await editor.locator(".react-flow__node-stage").click();
  await expect(chip(page, "test")).toBeVisible();
  await chip(page, "test").click();
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => "checks" in (await saved(page))).toBe(false);
});

test("15.1: an older host offers no field, shows what a stage has to be removed only, and is sent nothing", async ({ page }) => {
  await open(page, { framework: framework(["test"]) });
  await expect(line(page)).toHaveText(OLD);
  await expect(put(page)).toHaveCount(0);
  await expect(chip(page, "test")).toBeVisible();
  await expect(nameField(page)).toHaveCount(0);
  await chip(page, "test").press("Enter");
  await expect(checksOf(page)).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Tên giai đoạn 1" })).toBeFocused();
  expect(await callsTo(page, "host_check_list")).toEqual([]);
});

test("15.1: a host that takes workflows and no stage checks offers no field, and takes a workflow without them", async ({ page }) => {
  await open(page, { hostCopies: { local: {} } });
  await expect(line(page)).toHaveText("Máy này chưa có quy trình này.");
  await expect(checksOf(page)).toHaveCount(0);
  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
});

test("15.1: a workflow that already has stage checks is not offered to a host that takes none, until they are removed", async ({ page }) => {
  const editor = await open(page, { framework: framework(["test"]), hosts: [H1], hostCopies: { local: { ...NEW }, h1: {} } });
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(line(page)).toHaveText(OLD);
  await expect(put(page)).toHaveCount(0);
  await chip(page, "test").click();
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect(line(page)).toHaveText("build-01 chưa có quy trình này.");
  await expect(put(page)).toBeVisible();
  expect(await puts(page)).toEqual([]);
});

test("15.1: this machine's host without stage checks shows what a stage has, to be removed only", async ({ page }) => {
  await open(page, { framework: framework(["test"]), hostCopies: { local: {} } });
  await expect(line(page)).toHaveText(OLD);
  await expect(chip(page, "test")).toBeVisible();
  await expect(nameField(page)).toHaveCount(0);
  await expect(put(page)).toHaveCount(0);
});

test("AC38: a name from a file that the host would refuse stops the save, and can be removed", async ({ page }) => {
  const editor = await open(page, { framework: framework([" test"]), hostCopies: { local: { ...NEW } } });
  await expect(editor.getByRole("alert")).toContainText("không có dấu cách ở đầu hoặc cuối): Build");
  await expect(editor.getByRole("button", { name: "Chạy…" })).toBeDisabled();
  await expect(copy(page)).toContainText("Sửa lỗi của quy trình trước khi lưu lên host.");
  await expect(put(page)).toHaveAttribute("aria-disabled", "true");
  await editor.getByRole("button", { name: /^Bỏ kiểm tra/ }).click();
  await expect(editor.getByRole("alert")).toHaveCount(0);
});

test("13.6: a host without the workflow takes it after a question that names what goes, and then reads the same", async ({ page }) => {
  await open(page, { framework: framework(["test"]), hostCopies: { local: { ...NEW } } });
  await expect(line(page)).toHaveText("Máy này chưa có quy trình này.");
  await put(page).press("Enter");
  await expect(ask(page).getByRole("heading")).toHaveText("Lưu Ship lên máy này?");
  await expect(ask(page).getByRole("listitem")).toHaveText(["Thêm giai đoạn: Build.", "Thêm role: Dev."]);
  await expect(ask(page)).toContainText(LAST);
  await page.keyboard.press("Escape");
  await expect(ask(page)).toBeHidden();
  await expect(put(page)).toBeFocused();
  expect(await puts(page)).toEqual([]);

  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  await expect(put(page)).toHaveCount(0);
  await expect(line(page)).toBeFocused();
  const [sent] = await puts(page);
  expect(sent.hostId).toBeUndefined();
  expect(sent.args.seen).toBeNull();
  expect(sent.args.workflow.stages[0].checks).toEqual(["test"]);
  expect(sent.args.roles.map((r: any) => r.id)).toEqual(["dev"]);
});

test("13.6: a different copy says so; a check that goes away has its own line, and the copy shown is sent back as seen", async ({ page }) => {
  const theirs = { ...held(["test", "e2e"]), description: "cũ" };
  await open(page, { framework: framework(["test"]), hostCopies: { local: { ...NEW, workflows: { "wf-1": theirs }, roles: [role("dev", "Dev")] } } });
  await expect(line(page)).toHaveText("Bản trên máy này khác bản này.");
  await put(page).click();
  await expect(ask(page).getByRole("listitem")).toHaveText([
    "Đổi mô tả.",
    "Sửa giai đoạn: Build.",
    "Giai đoạn Build không còn cần kiểm tra e2e.",
    "Giữ role như trên host: Dev.",
  ]);
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  expect((await puts(page))[0].args.seen).toEqual(theirs);
});

test("13.6: with an unsaved edit the button is off and says why, and after the save it works", async ({ page }) => {
  const editor = await open(page, { hostCopies: { local: { ...NEW } } });
  await editor.getByRole("textbox", { name: "Mô tả một dòng" }).fill("mới");
  await expect(copy(page)).toContainText("Lưu quy trình trước khi lưu lên host.");
  await expect(put(page)).toHaveAttribute("aria-disabled", "true");
  await put(page).press("Enter");
  await expect(ask(page)).toBeHidden();
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect(put(page)).toHaveAttribute("aria-disabled", "false");
});

test("13.6: busy, refused, and an answer that was lost", async ({ page }) => {
  const editor = await open(page, { hostCopies: { local: { ...NEW, delay: 600, refuse: { code: "exists", message: "Đã có quy trình tên này." } } } });
  await put(page).click();
  await yes(page).click();
  await expect(yes(page)).toHaveText("Đang lưu…");
  await expect(yes(page)).toBeDisabled();
  await expect(copy(page).getByRole("alert")).toHaveText("Đã có quy trình tên này.");
  await expect(ask(page)).toBeHidden();
  await expect(line(page)).toHaveText("Máy này chưa có quy trình này.");

  // a new saved copy: the refusal was of the old one
  await editor.getByRole("textbox", { name: "Mô tả một dòng" }).fill("mới");
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect(copy(page).getByRole("alert")).toHaveCount(0);
  // and asking to read again takes it away too
  await put(page).click();
  await host(page, "local", { refuse: { code: "exists", message: "Từ chối." }, fail: { code: "internal", message: "store is busy" } });
  await yes(page).click();
  await expect(copy(page).getByRole("alert")).toHaveText("Từ chối.");
  await host(page, "local", { fail: null });
  await copy(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(line(page)).toHaveText("Máy này chưa có quy trình này.");
  await expect(copy(page).getByRole("alert")).toHaveCount(0);

  // the put arrives and its answer does not: the copy is read again, and no failure is said
  await host(page, "local", { delay: 0, lose: true });
  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  await expect(copy(page).getByRole("alert")).toHaveCount(0);
});

test("13.6: a host that is not ready, or whose read fails, says so and can be asked again", async ({ page }) => {
  await open(page, { hostDown: "host không khởi động được", hostCopies: { local: { ...NEW } } });
  await expect(line(page)).toHaveText("Host chưa sẵn sàng.");
  await expect(put(page)).toHaveCount(0);
  await page.evaluate(() => {
    const s = (window as any).__fake.state;
    delete s.hostDown;
    s.hostCopies.local.fail = { code: "internal", message: "store is busy" };
  });
  await copy(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(line(page)).toHaveText("store is busy");
  await host(page, "local", { fail: null });
  await copy(page).getByRole("button", { name: "Thử lại" }).press("Enter");
  await expect(line(page)).toHaveText("Máy này chưa có quy trình này.");
  await expect(line(page)).toBeFocused();
});

test("13.6: a copy from an extension, or one that cannot be read, is not offered a put", async ({ page }) => {
  await open(page, { hosts: [H1], hostCopies: { local: { ...NEW, workflows: { "wf-1": held() }, extension: "Kit" }, h1: { unreadable: true } } });
  await expect(line(page)).toHaveText("Bản trên máy này đi cùng extension Kit, chỉ đổi được bằng extension đó.");
  await expect(put(page)).toHaveCount(0);
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(line(page)).toHaveText("ikeTerm này không đọc được bản trên build-01. Cập nhật ikeTerm rồi thử lại.");
  await expect(put(page)).toHaveCount(0);
});

test("13.6: a remote host is picked, read and put to by its id", async ({ page }) => {
  await open(page, { hosts: [H1], hostCopies: { local: { ...NEW, workflows: { "wf-1": held() } }, h1: {} } });
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(line(page)).toHaveText("build-01 chưa có quy trình này.");
  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên build-01 giống bản này.");
  expect((await puts(page)).map((p) => p.hostId)).toEqual(["h1"]);
});

test("13.1: the run dialog says a Claude tab does not run the checks of a stage", async ({ page }) => {
  const editor = await open(page, { framework: framework(["test", "lint"]), hostCopies: { local: { ...NEW } } });
  await editor.getByRole("button", { name: "Chạy…" }).click();
  await expect(page.getByRole("dialog").getByRole("note").filter({ hasText: "Tab Claude" })).toHaveText(
    "Tab Claude không tự chạy kiểm tra của giai đoạn: test, lint. Muốn giai đoạn chờ kiểm tra, hãy chạy trên host.",
  );
});

test("13.6: the field, the line and the question read in English", async ({ page }) => {
  await open(page, { framework: framework(["test"]), hostCopies: { local: { ...NEW } } }, "en");
  await expect(page.getByRole("group", { name: "Checks that must pass" })).toContainText("The repo of a run must have an approved check");
  await expect(line(page)).toHaveText("This machine does not have this workflow yet.");
  await copy(page).getByRole("button", { name: "Save to host" }).click();
  await expect(ask(page)).toContainText("Save Ship to this machine?");
  await expect(ask(page)).toContainText("Add stages: Build.");
  await expect(ask(page)).not.toContainText("giai đoạn");
});

test("13.6: the copy changed after the question: said, read again, and the next put sends the copy now shown", async ({ page }) => {
  const first = { ...held(), description: "một" };
  const second = { ...held(), description: "hai" };
  await open(page, { hostCopies: { local: { ...NEW, workflows: { "wf-1": first }, roles: [role("dev", "Dev")] } } });
  await put(page).click();
  await expect(ask(page)).toBeVisible();
  await host(page, "local", { workflows: { "wf-1": second } });
  await yes(page).click();
  await expect(copy(page).getByRole("alert")).toHaveText("Bản trên host vừa đổi. Xem lại rồi lưu lại.");
  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  await expect(copy(page).getByRole("alert")).toHaveCount(0);
  expect((await puts(page)).map((p) => p.args.seen)).toEqual([first, second]);
});

test("13.6: after a put the list of the runs view reads that host again", async ({ page }) => {
  await start(page, { hostWorkflows: true, hosts: [H1], hostCopies: { local: { ...NEW }, h1: { ...NEW } } });
  await runs(page);
  await expect.poll(async () => (await callsTo(page, "framework_import")).length).toBe(1);
  await toEditor(page);
  const reads = async (hostId?: string) => (await callsTo(page, "workflow_list")).filter((c) => c.args.hostId === hostId).length;
  for (const [id, name] of [
    [undefined, "Máy này"],
    ["h1", "build-01"],
  ] as const) {
    await copy(page).getByRole("combobox", { name: "Máy" }).click();
    await page.getByRole("option", { name }).click();
    await expect(put(page)).toBeVisible();
    const before = await reads(id);
    await put(page).click();
    await yes(page).click();
    await expect.poll(() => reads(id)).toBeGreaterThan(before);
  }
});

// one sound, one with stage checks (no host here takes them), one the host would refuse by its name
const mixed = (...ids: string[]) =>
  JSON.stringify({
    version: 1,
    roles: [role("dev", "Dev")],
    workflows: [flow(), { ...flow(["test"]), id: "wf-2", name: "Checked" }, { ...flow(), id: "wf-3", name: "Sh\u00a0ip" }].filter((w) => ids.includes(w.id)),
    bindings: [],
  });
const LEFT = "Chưa chuyển lên host vì host không nhận:";
const CHECKED = "Chưa chuyển lên host vì host chưa nhận giai đoạn có kiểm tra:";
const imports = async (page: Page) =>
  (await callsTo(page, "framework_import")).map((c) => ({ hostId: c.args.hostId, ids: (c.args as any).import.workflows.map((w: any) => w.id) }));

test("13.6: the hand-over to this machine's host names what stays here", async ({ page }) => {
  await start(page, { hostWorkflows: true, framework: mixed("wf-1", "wf-2", "wf-3"), hostCopies: { local: {} } });
  const view = await runs(page);
  await expect(view.getByRole("alert").filter({ hasText: LEFT })).toContainText(`${LEFT} Sh ip. Sửa trong Framework rồi lưu lên host. ${CHECKED} Checked.`);
  expect(await imports(page)).toEqual([{ hostId: undefined, ids: ["wf-1", "wf-2"] }]);
});

test("13.6: a remote host is told why nothing, or not all, of the Framework reached it", async ({ page }) => {
  await start(page, { hostWorkflows: true, framework: mixed("wf-3"), hosts: [H1] });
  const view = await runs(page);
  await view.getByRole("button", { name: "Chạy trên host" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Chạy ở" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await dialog.getByRole("button", { name: "Nhập Framework vào host này" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: LEFT })).toContainText(`${LEFT} Sh ip.`);
  await expect(dialog.getByTestId("host-needs-framework")).toBeVisible();
  expect(await imports(page)).toEqual([]);
});

test("13.6: a remote host that takes no stage checks is told which workflows it did not get", async ({ page }) => {
  await start(page, { hostWorkflows: true, framework: mixed("wf-2"), hosts: [H1] });
  const view = await runs(page);
  await view.getByRole("button", { name: "Chạy trên host" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Chạy ở" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await dialog.getByRole("button", { name: "Nhập Framework vào host này" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: CHECKED })).toContainText(`${CHECKED} Checked.`);
  await expect(dialog.getByText(LEFT)).toHaveCount(0);
  await expect(dialog.getByTestId("host-needs-framework")).toBeVisible();
  expect((await imports(page)).map((i) => i.hostId)).toEqual([undefined, "h1"]);
});

test("AC38: a hidden character in a workflow's or a role's name stops the save", async ({ page }) => {
  const editor = await open(page, { hostCopies: { local: { ...NEW } } });
  await editor.getByRole("textbox", { name: "Tên", exact: true }).fill("Sh\u00a0ip");
  await expect(page.getByRole("alert").filter({ hasText: "Tên quy trình có ký tự ẩn: gõ lại bằng tay." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lưu quy trình" })).toBeDisabled();
  await page.getByRole("button", { name: "Hủy" }).click();

  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  const name = page.getByRole("region", { name: "Dev", exact: true }).getByLabel("Tên", { exact: true });
  await name.fill("D\u200bev");
  await expect(page.getByRole("alert").filter({ hasText: "Tên role có ký tự ẩn: gõ lại bằng tay." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lưu role" })).toBeDisabled();
});

test("AC38: at ten checks the field goes and the group keeps the focus; composing text is not added by Enter", async ({ page }) => {
  const nine = Array.from({ length: 9 }, (_, i) => `c${i}`);
  await open(page, { framework: framework(nine), hostCopies: { local: { ...NEW } } });
  await nameField(page).fill("last");
  await nameField(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(chip(page, "last")).toHaveCount(0);
  await nameField(page).press("Enter");
  await expect(checksOf(page)).toContainText("Tối đa 10 kiểm tra.");
  await expect(nameField(page)).toHaveCount(0);
  await expect(checksOf(page)).toBeFocused();
  await chip(page, "last").press("Enter");
  await expect(checksOf(page)).toBeFocused();
  await expect(nameField(page)).toBeVisible();
});

test("13.6: what stayed here is said until that host holds it: a put of another, or elsewhere, takes nothing away", async ({ page }) => {
  const odd = (id: string, name: string) => ({ ...flow(), id, name });
  const three = JSON.stringify({
    version: 1,
    roles: [role("dev", "Dev")],
    workflows: [flow(), odd("wf-3", "Sh\u00a0ip"), odd("wf-4", "Do\u00a0ne")],
    bindings: [],
  });
  await start(page, { hostWorkflows: true, framework: three, hosts: [H1], hostCopies: { local: { ...NEW }, h1: { ...NEW } } });
  const said = (await runs(page)).getByRole("alert").filter({ hasText: LEFT });
  await expect(said).toContainText(`${LEFT} Sh ip, Do ne.`);
  const editor = await toEditor(page);
  await copy(page).getByRole("combobox", { name: "Máy" }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await put(page).click();
  await yes(page).click();
  await expect(line(page)).toHaveText("Bản trên build-01 giống bản này.");
  await expect(said).toContainText(`${LEFT} Sh ip, Do ne.`);

  const fix = async (was: RegExp, name: string) => {
    await page.getByRole("list", { name: "Danh sách" }).getByRole("button", { name: was }).click();
    const field = page.getByRole("textbox", { name: "Tên", exact: true });
    await field.fill(name);
    await page.getByRole("button", { name: "Lưu quy trình" }).click();
    await put(page).click();
    await yes(page).click();
    await expect(line(page)).toHaveText("Bản trên máy này giống bản này.");
  };
  await expect(editor).toBeVisible();
  await fix(/^Sh\sip/, "Ba");
  await expect(said).toContainText(`${LEFT} Do ne.`);
  await fix(/^Do\sne/, "Bon");
  await expect(said).toHaveCount(0);
});

// a monitor whose rule waits for approval: its sentence names the workflow
const monitor = {
  id: "hm-1",
  name: "Bugs",
  repo: "/r/app",
  kind: "custom",
  tool: "shell",
  params: {},
  everySec: 300,
  on: true,
  requests: [],
  workflow: "wf-1",
  prompt: "",
  rule: { perHour: 2 },
  lastError: null,
};
const listed = (name: string) => [{ id: "wf-1", name, description: "", stages: 1, steps: 1, builtin: false }];
async function monitorRow(page: Page) {
  await page.getByRole("button", { name: "Monitor", exact: true }).click();
  // by test id alone: the panel stays mounted under Settings, in an inert shell
  return page.getByTestId("host-monitor-hm-1");
}

test("13.6: after a put that renames, a monitor's rule goes from the old name to the new one and never shows the id", async ({ page }) => {
  // wide enough that the top bar keeps "Cài đặt" beside the open Monitor panel, instead of under "Thêm công cụ"
  await page.setViewportSize({ width: 1920, height: 900 });
  await start(page, {
    hostWorkflows: true,
    wfWorkflows: listed("Ship"),
    hostMonitors: { local: [monitor] },
    hostCopies: { local: { ...NEW, workflows: { "wf-1": held() } } },
  });
  const row = await monitorRow(page);
  await expect(row).toContainText("host tự chạy Ship trong");
  await page.evaluate(() => {
    const w = window as any;
    w.__sawId = false;
    new MutationObserver(() => (w.__sawId ||= document.body.textContent!.includes("tự chạy wf-1"))).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    // the names are answered late, so what the row says meanwhile is seen
    w.__fake.state.wfListDelayMs = 500;
  });
  await toEditor(page);
  await page.getByRole("textbox", { name: "Tên", exact: true }).fill("Ship 2");
  await page.getByRole("button", { name: "Lưu quy trình" }).click();
  await put(page).click();
  await yes(page).click();
  // the next poll is 15 s away: the put itself has the names read
  await expect(row).toContainText("host tự chạy Ship 2 trong", { timeout: 5000 });
  expect(await page.evaluate(() => (window as any).__sawId)).toBe(false);
});

test("13.6: a list read before a put and answered after the next one does not bring the old name back", async ({ page }) => {
  await start(page, { hostWorkflows: true, wfWorkflows: listed("Ship"), hostMonitors: { local: [monitor] } });
  const row = await monitorRow(page);
  await expect(row).toContainText("host tự chạy Ship trong");
  const changed = () => page.evaluate(() => void window.dispatchEvent(new CustomEvent("iketerm:workflows-changed", { detail: "local" })));
  const reads = async () => (await callsTo(page, "workflow_list")).length;
  const before = await reads();
  await page.evaluate(() => void ((window as any).__fake.state.wfListDelayMs = 1500));
  await changed();
  await expect.poll(reads).toBeGreaterThan(before);
  await page.evaluate((list) => Object.assign((window as any).__fake.state, { wfListDelayMs: 0, wfWorkflows: list }), listed("Ship 2"));
  await changed();
  await expect(row).toContainText("host tự chạy Ship 2 trong");
  await page.waitForTimeout(2000);
  await expect(row).toContainText("host tự chạy Ship 2 trong");
});

// The host answers `conditions` here, on top of the mock's copy.
test("a stage condition: the only step left is still named, a suggested check keeps the focus, a failed read is not an old host", async ({ page }) => {
  const step = (id: string) => ({ id, role: "dev", task: "{{task}}" });
  const plan = { ...stage(), id: "s1", name: "Plan", steps: [step("a"), step("b")] };
  const build = { ...stage(), id: "s2", name: "Build", condition: { fact: "findings", stage: "s1", step: "a", severity: "low", is: "at_least", n: 1 } };
  const workflow = { id: "wf-1", name: "Ship", description: "", stages: [plan, build] };
  await start(page, {
    framework: JSON.stringify({ version: 1, roles: [role("dev", "Dev")], workflows: [workflow], bindings: [] }),
    hostCopies: { local: { stageChecks: true, fail: { code: "internal", message: "store is busy" } } },
  });
  await page.evaluate(() => {
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, ...rest: unknown[]) => Promise<object> } }).__TAURI_INTERNALS__;
    const real = tauri.invoke;
    tauri.invoke = async (cmd, ...rest) => {
      if (cmd === "workflow_nodes") return 3 as unknown as object;
      const answer = await real(cmd, ...rest);
      return cmd === "host_workflow_look" ? { ...answer, conditions: true } : answer;
    };
  });
  const region = await toEditor(page);
  const condition = region.getByRole("group", { name: "Giai đoạn 2", exact: true }).getByRole("group", { name: "Điều kiện chạy" }).first();
  await expect(condition).toContainText("Chưa đọc được host trên máy này.");
  await expect(condition).not.toContainText("chưa xét được");
  await host(page, "local", { fail: null });
  await region.getByTestId("host-copy").getByRole("button", { name: "Thử lại" }).click();

  const where = condition.getByRole("combobox", { name: "Đếm lỗi ở" });
  await expect(where).toHaveText("Plan › Dev (1)");
  await region.getByRole("group", { name: "Giai đoạn 1", exact: true }).getByRole("button", { name: "Bỏ bước 2" }).click();
  await expect(where).toHaveText("Plan › Dev");

  await condition.getByRole("combobox", { name: "Xét theo" }).click();
  await page.getByRole("option", { name: "Kiểm tra", exact: true }).click();
  await condition.getByRole("button", { name: "lint", exact: true }).press("Enter");
  const name = condition.getByRole("textbox", { name: "Tên kiểm tra được hỏi" });
  await expect(name).toHaveValue("lint");
  await expect(name).toBeFocused();
});
