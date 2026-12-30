// A workflow a host lists with no stage is one this version cannot read: it is in no picker, it is named on the runs page, and it can be deleted.
import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

const GOOD = { id: "wf-feature", name: "Tính năng", description: "", stages: 2, steps: 3, builtin: false };
const BROKEN = { id: "wf-broken", name: "Quy trình mới hơn", description: "", stages: 0, steps: 0, builtin: false };

async function openRuns(page: Page, wfWorkflows: unknown[]) {
  await installTauri(page, { hostWorkflows: true, wfRuns: [], wfWorkflows } as unknown as Fake);
  await page.addInitScript(() => localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  return page.getByTestId("workflow-runs");
}

test("an unreadable workflow is named on the runs page and is in no run picker", async ({ page }) => {
  const view = await openRuns(page, [BROKEN, GOOD]);
  await expect(view.getByTestId("unreadable-workflow")).toContainText("chưa đọc được quy trình “Quy trình mới hơn”");
  await view.getByRole("button", { name: "Chạy trên host" }).click();
  const picker = page.getByRole("dialog").getByRole("combobox", { name: "Quy trình" });
  // listed first, so a dialog that took it would pick it
  await expect(picker).toContainText("Tính năng");
  await picker.click();
  await expect(page.getByRole("option")).toHaveText([/Tính năng/]);
});

test("delete is asked for with the name, and a refusal leaves the workflow in sight", async ({ page }) => {
  const view = await openRuns(page, [BROKEN, GOOD]);
  const del = view.getByRole("button", { name: "Xóa quy trình “Quy trình mới hơn” trên Máy này" });
  const confirm = page.locator("[data-confirm]");
  await del.click();
  await expect(confirm).toContainText("Quy trình mới hơn");
  await expect(confirm).toContainText("cách dùng quy trình nêu tên nó sẽ không chạy được nữa");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  expect(await callsTo(page, "workflow_delete")).toEqual([]);

  await setFake(page, { wfDeleteError: "host từ chối xóa" });
  await del.click();
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(view).toContainText("host từ chối xóa");
  await expect(view.getByTestId("unreadable-workflow")).toBeVisible();

  await setFake(page, { wfDeleteError: null });
  await del.click();
  await confirm.getByRole("button", { name: "Xóa" }).click();
  await expect(view.getByTestId("unreadable-workflow")).toHaveCount(0);
  await expect(view).toBeFocused();
  expect((await callsTo(page, "workflow_delete")).at(-1)?.args).toEqual({ id: "wf-broken" });
});

test("a host with only unreadable workflows offers no run, and one of an extension no delete", async ({ page }) => {
  const view = await openRuns(page, [BROKEN, { ...BROKEN, id: "wf-of-ext", name: "Của tiện ích", extension: "ext-1" }]);
  const ofExtension = view.getByTestId("unreadable-workflow").filter({ hasText: "Của tiện ích" });
  await expect(ofExtension).toContainText("gỡ phần mở rộng để xóa");
  await expect(ofExtension.getByRole("button")).toHaveCount(0);
  await expect(view.getByTestId("unreadable-workflow")).toHaveCount(2);
  await expect(view.getByRole("button", { name: "Chạy trên host" })).toBeDisabled();
});

test("deleting this machine's only workflow hands the Framework over again", async ({ page }) => {
  const view = await openRuns(page, [BROKEN]);
  await expect(view.getByRole("button", { name: "Chạy trên host" })).toBeDisabled();
  expect(await callsTo(page, "framework_import")).toEqual([]);
  await view.getByRole("button", { name: "Xóa quy trình “Quy trình mới hơn” trên Máy này" }).click();
  await page.locator("[data-confirm]").getByRole("button", { name: "Xóa" }).click();
  await expect(view.getByRole("button", { name: "Chạy trên host" })).toBeEnabled();
  expect(await callsTo(page, "framework_import")).toHaveLength(1);
});
