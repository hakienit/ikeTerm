import { expect, test, type Page, type Locator } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { callsTo, emit, installTauri, refuseCalls, setFake, stagePushGate, type Fake } from "./mock";
import { translate } from "../src/lib/translate";

// H2b / IKE-273: the push gate of a workflow stage, as the Desktop shows and decides it (docs/h2b-gated-push-spec.md, AC11, AC16, AC20-AC22, AC28).
// Written from the contract (8.2 wire, 8.3 UI), before the UI exists. Test ids and button names it relies on:
//   push-gate-dialog, push-gate-remote, push-gate-commits, push-gate-paths, push-gate-ci-flag, push-gate-error,
//   push-gate-title, push-gate-body, push-gate-branch, push-gate-link,
//   buttons "Xem và duyệt push" (stage footer), "Duyệt push", "Từ chối", "Thử lại", "Kiểm tra lại".

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.addInitScript(() => localStorage.getItem("iketerm.agentsLayout") ?? localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

const stage = (id: string, name: string) => ({ id, name, state: "running", round: 0, manual: false, steps: [] });
const run = (name: string, stages = [stage("ship", "Push")]) => ({
  id: "wr-1",
  workflowId: "wf",
  name,
  taskId: "tk-1",
  state: "running",
  ticket: "",
  createdAt: "2026-12-10T10:00:00Z",
  decidedBy: "desktop",
  trace: {},
  stages,
});
const task = { id: "tk-1", title: "Fix login", prompt: "", cwd: "/r/app", repo: null, desired: "active", observed: "running" };

/** Opens the Agents run view on the one run, with the given gates held by this machine's host. */
async function openRun(page: Page, gates: any[], fake: Fake = {}, stages?: any[]) {
  await boot(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [run("Ship it", stages)], wfGates: gates, ...fake } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  return view;
}

/** Opens the push dialog of the stage `ship`. */
async function openDialog(page: Page, view = page.getByTestId("workflow-runs")) {
  // the footer button says "Xem và duyệt push" while the gate waits for a decision, "Xem push" once it is approved
  await view
    .getByTestId("run-stage-ship")
    .getByTestId("push-gate-footer")
    .getByRole("button", { name: /^Xem (và duyệt )?push$/ })
    .click();
  const dialog = page.getByTestId("push-gate-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

/** What the host does when a gate changes: the list answers with the new gate, and the event tells the page. */
async function hostChanges(page: Page, kind: "gate.updated" | "gate.pushed" | "gate.decided", gate: any, hostId?: string) {
  if (hostId) await page.evaluate(([h, g]) => ((window as any).__fake.state.remote[h].gates = [g]), [hostId, gate] as const);
  else await setFake(page, { wfGates: [gate] });
  await emit(page, "task-event", { ...(hostId ? { hostId } : {}), kind, task, execution: null, gate });
}

const order = (page: Page, ...cmds: string[]) =>
  page.evaluate((c) => (window as any).__fake.calls.map((x: any) => x.cmd).filter((x: string) => c.includes(x)), cmds);

test("the push dialog shows the redacted address, branch, base, head, the commits with their total, the changed paths with the CI one flagged, and the title and body", async ({
  page,
}) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  // the host sends the address with no userinfo; nothing of a credential is on the screen
  await expect(dialog.getByTestId("push-gate-remote")).toContainText("https://github.com/acme/app.git");
  await expect(dialog).not.toContainText("tok@");
  await expect(dialog).toContainText("ikt/fix-login");
  await expect(dialog).toContainText("origin/main");
  await expect(dialog).toContainText("abc1234");
  // 3 commits are listed, 60 are on the branch: the total is said
  const commits = dialog.getByTestId("push-gate-commits");
  await expect(commits).toContainText("Fix the login redirect");
  await expect(commits).toContainText("Add a login test");
  await expect(commits).toContainText("Rename the helper");
  await expect(commits).toContainText("Ben");
  await expect(dialog).toContainText("Commit: 3 trên 60");
  // 2 paths are listed of 75; the one a CI system runs carries the mark, the other does not
  const paths = dialog.getByTestId("push-gate-paths");
  await expect(paths).toContainText(".github/workflows/ci.yml");
  await expect(paths).toContainText("src/login.ts");
  await expect(dialog).toContainText("File đổi: 2 trên 75");
  await expect(paths.getByTestId("push-gate-ci-flag")).toHaveCount(1);
  await expect(dialog.getByTestId("push-gate-title")).toHaveValue("Fix login");
  await expect(dialog.getByTestId("push-gate-body")).toHaveValue("The login page now redirects.");
  // nothing has been decided or edited by looking
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
  expect(await callsTo(page, "gate_push_edit")).toHaveLength(0);
});

test("a push with no CI path has no CI mark", async ({ page }) => {
  await openRun(page, [stagePushGate({}, { ci: false, paths: [{ path: "src/login.ts", committed: true, uncommitted: false, ci: false }], pathsTotal: 1 })]);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("push-gate-paths")).toContainText("src/login.ts");
  await expect(dialog.getByTestId("push-gate-ci-flag")).toHaveCount(0);
});

test("a push gate offers the dialog and no inline Approve, while a plain stage gate keeps its inline Approve with the same exact arguments", async ({
  page,
}) => {
  const plain: any = stagePushGate({ id: "gt-2", stage: "check", label: "Approve the build" });
  delete plain.push;
  const view = await openRun(page, [stagePushGate(), plain], {}, [stage("check", "Check"), stage("ship", "Push")]);
  // the push gate: a button that opens the dialog, never the inline Approve or Reject
  const ship = view.getByTestId("run-stage-ship");
  await expect(ship.getByRole("button", { name: "Xem và duyệt push" })).toBeVisible();
  await expect(ship.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  await expect(ship.getByRole("button", { name: "Từ chối", exact: true })).toHaveCount(0);
  // the plain gate: the inline buttons, and `gate_decide` carries nothing of a push
  const check = view.getByTestId("run-stage-check");
  await expect(check.getByRole("button", { name: "Xem và duyệt push" })).toHaveCount(0);
  await check.getByRole("button", { name: "Duyệt", exact: true }).click();
  expect((await callsTo(page, "gate_decide")).at(-1)!.args).toEqual({ id: "gt-2", approve: true });
});

test("approving a push gate sends the head, the stamp and the text hash of what the dialog showed, and no edit when nothing was edited", async ({ page }) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Duyệt push", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_decide"))[0].args).toEqual({
    id: "gt-1",
    approve: true,
    head: "abc1234def5678abc1234def5678abc1234def56",
    stamp: "stamp-1",
    textHash: "th-0",
  });
  expect(await callsTo(page, "gate_push_edit")).toHaveLength(0);
});

test("editing the title, the body and the new branch name then approving saves them with gate_push_edit first, then approves with the edited gate's text hash", async ({
  page,
}) => {
  await openRun(page, [stagePushGate({}, { newBranch: true, branch: "ikt/run-1" })]);
  const dialog = await openDialog(page);
  await dialog.getByTestId("push-gate-title").fill("Fix the login redirect");
  await dialog.getByTestId("push-gate-body").fill("Line one.\nLine two.");
  await dialog.getByTestId("push-gate-branch").fill("ikt/fix-login-redirect");
  await dialog.getByRole("button", { name: "Duyệt push", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect(await order(page, "gate_push_edit", "gate_decide")).toEqual(["gate_push_edit", "gate_decide"]);
  expect((await callsTo(page, "gate_push_edit"))[0].args).toMatchObject({
    id: "gt-1",
    title: "Fix the login redirect",
    body: "Line one.\nLine two.",
    branch: "ikt/fix-login-redirect",
  });
  // the edit raised the gate's `rev` and hash (the fake host, like the real one); the decision carries the hash of the edited text
  expect((await callsTo(page, "gate_decide"))[0].args).toEqual({
    id: "gt-1",
    approve: true,
    head: "abc1234def5678abc1234def5678abc1234def56",
    stamp: "stamp-1",
    textHash: "th-1",
  });
});

test("a push gate of a remote host is decided on that host, with the host id and the shown binding", async ({ page }) => {
  const g = stagePushGate();
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
    remote: { h1: { workflows: [], runs: [run("Remote run")], gates: [g] } },
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-h1/wr-1").click();
  const dialog = await openDialog(page, view);
  await dialog.getByTestId("push-gate-title").fill("Remote title");
  await dialog.getByRole("button", { name: "Duyệt push", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_push_edit"))[0].args).toMatchObject({ id: "gt-1", hostId: "h1", title: "Remote title" });
  expect((await callsTo(page, "gate_decide"))[0].args).toEqual({
    id: "gt-1",
    approve: true,
    hostId: "h1",
    head: "abc1234def5678abc1234def5678abc1234def56",
    stamp: "stamp-1",
    textHash: "th-1",
  });
});

test("rejecting a push gate decides it with approve false and edits nothing", async ({ page }) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Từ chối", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_decide"))[0].args).toMatchObject({ id: "gt-1", approve: false });
  expect(await callsTo(page, "gate_push_edit")).toHaveLength(0);
  // the host settles the stage "not pushed": the dialog says so
  await hostChanges(page, "gate.decided", { ...stagePushGate(), state: "rejected", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" });
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toHaveCount(0);
});

test("a blocked push gate shows the reason with Approve off, and Kiểm tra lại asks the host again and the gate can then be approved", async ({ page }) => {
  const reason = "the folder's config sets credential.helper: push it by hand from Changes";
  await openRun(page, [stagePushGate({}, { blocked: reason })]);
  const dialog = await openDialog(page);
  await expect(dialog).toContainText(reason);
  // Approve is off: not offered at all, or offered and disabled
  const off = dialog.getByRole("button", { name: "Duyệt push", exact: true });
  expect((await off.count()) === 0 || (await off.isDisabled())).toBe(true);
  await dialog.getByRole("button", { name: "Kiểm tra lại", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_push_retry")).length).toBe(1);
  expect((await callsTo(page, "gate_push_retry"))[0].args).toEqual({ id: "gt-1" });
  // the host built the payload again: the cause is gone, `rev` rose
  const fresh = stagePushGate({}, { rev: 1, textHash: "th-r1", stamp: "stamp-2" });
  await hostChanges(page, "gate.updated", fresh);
  await expect(dialog).not.toContainText(reason);
  const approve = dialog.getByRole("button", { name: "Duyệt push", exact: true });
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_decide"))[0].args).toEqual({
    id: "gt-1",
    approve: true,
    head: "abc1234def5678abc1234def5678abc1234def56",
    stamp: "stamp-2",
    textHash: "th-r1",
  });
});

test("a failed push shows the error and Thử lại retries through gate_push_retry; the error goes when the push runs again", async ({ page }) => {
  const failed = stagePushGate(
    { state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" },
    { error: "the host could not push: remote: pre-receive hook declined" },
  );
  await openRun(page, [failed]);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("push-gate-error")).toContainText("the host could not push: remote: pre-receive hook declined");
  // an approved gate is not decided again
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_push_retry")).length).toBe(1);
  expect((await callsTo(page, "gate_push_retry"))[0].args).toEqual({ id: "gt-1" });
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
  await hostChanges(page, "gate.updated", { ...failed, push: { ...failed.push, error: undefined, pushing: true } });
  await expect(dialog.getByTestId("push-gate-error")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Thử lại", exact: true })).toHaveCount(0);
});

test("a pushed gate shows the pull request link, and the link opens through the app's opener", async ({ page }) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  const url = "https://github.com/acme/app/pull/7";
  await hostChanges(page, "gate.pushed", {
    ...stagePushGate(
      { state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" },
      { pushed: "abc1234def5678abc1234def5678abc1234def56", url },
    ),
  });
  const link = dialog.getByTestId("push-gate-link");
  await expect(link).toContainText(url);
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toHaveCount(0);
  await link.click();
  await expect.poll(async () => (await callsTo(page, "plugin:opener|open_url")).length).toBe(1);
  expect((await callsTo(page, "plugin:opener|open_url"))[0].args).toMatchObject({ url });
});

test("a gate.updated event replaces what the dialog shows, and the next approval carries the new binding", async ({ page }) => {
  await openRun(page, [stagePushGate({}, { ci: false, paths: [{ path: "src/login.ts", committed: true, uncommitted: false, ci: false }], pathsTotal: 1 })]);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("push-gate-ci-flag")).toHaveCount(0);
  await expect(dialog.getByTestId("push-gate-commits")).toContainText("Fix the login redirect");
  // the folder changed after the gate was made: the host sends the new content, `rev` 1
  await hostChanges(
    page,
    "gate.updated",
    stagePushGate(
      {},
      {
        rev: 1,
        head: "9999999aaaaaaa9999999aaaaaaa9999999aaaaa",
        stamp: "stamp-9",
        textHash: "th-9",
        commits: [{ hash: "9999999", subject: "Touch the pipeline", author: "Cy" }],
        total: 1,
        title: "New title from the host",
      },
    ),
  );
  await expect(dialog.getByTestId("push-gate-commits")).toContainText("Touch the pipeline");
  await expect(dialog.getByTestId("push-gate-commits")).not.toContainText("Fix the login redirect");
  await expect(dialog.getByTestId("push-gate-paths").getByTestId("push-gate-ci-flag")).toHaveCount(1);
  await expect(dialog).toContainText("9999999");
  await expect(dialog.getByTestId("push-gate-title")).toHaveValue("New title from the host");
  // a push that changes a CI path is still approved at the Desktop
  await dialog.getByRole("button", { name: "Duyệt push", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_decide"))[0].args).toEqual({
    id: "gt-1",
    approve: true,
    head: "9999999aaaaaaa9999999aaaaaaa9999999aaaaa",
    stamp: "stamp-9",
    textHash: "th-9",
  });
});

test("a refused approval shows the host's message in the dialog, which stays open for another look", async ({ page }) => {
  await openRun(page, [stagePushGate()], { gateDecideError: "the push changed; look again" });
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Duyệt push", exact: true }).click();
  await expect(dialog).toContainText("the push changed; look again");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Từ chối", exact: true })).toBeEnabled();
});

test("the push dialog works by keyboard: Tab reaches Từ chối and Duyệt push, Esc closes it, Enter in the title approves", async ({ page }) => {
  await openRun(page, [stagePushGate()]);
  // the stage's button opens it from the keyboard
  await page.getByTestId("run-stage-ship").getByRole("button", { name: "Xem và duyệt push" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("push-gate-dialog");
  await expect(dialog).toBeVisible();
  // Tab from the title walks the buttons of the dialog
  await dialog.getByTestId("push-gate-title").focus();
  const seen = new Set<string>();
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    seen.add(await page.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim()));
  }
  expect(seen.has("Từ chối")).toBe(true);
  expect(seen.has("Duyệt push")).toBe(true);
  // the focus stays inside the dialog
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="push-gate-dialog"]'))).toBe(true);
  // nothing was decided by moving around
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
  // Enter in the title approves
  await page.getByTestId("run-stage-ship").getByRole("button", { name: "Xem và duyệt push" }).click();
  await page.getByTestId("push-gate-title").focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await callsTo(page, "gate_decide")).length).toBe(1);
  expect((await callsTo(page, "gate_decide"))[0].args).toMatchObject({ id: "gt-1", approve: true, textHash: "th-0" });
});

// the Stage editor and the wire to a host that has no workflow yet (spec 8.3: "send push: true only when on")
const savedFramework = async (page: Page) => JSON.parse((await callsTo(page, "framework_save")).at(-1)!.args.json);

test("the Stage editor's push switch is off by default, and a saved stage has push true only when it is on", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: "Cài đặt" }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: "Phần của Framework" })
    .getByRole("button", { name: /^Quy trình/ })
    .click();
  await page.getByRole("button", { name: "+ Quy trình mới" }).click();
  await page.getByRole("region", { name: "Quy trình mới" }).getByLabel("Tên", { exact: true }).fill("Mini");
  const mini = page.getByRole("region", { name: "Mini" });
  await mini.getByLabel("Tên giai đoạn 1").fill("Build");
  await mini.getByLabel("Việc của bước 1").fill("Build it. {{task}}");
  await mini.getByLabel("Role của bước 1").click();
  await page.getByRole("option", { name: "Developer" }).click();
  const sw = mini.getByRole("switch", { name: /Kết thúc bằng push/ });
  await expect(sw).not.toBeChecked();
  await mini.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => (await callsTo(page, "framework_save")).length).toBe(1);
  expect((await savedFramework(page)).workflows.find((w: any) => w.name === "Mini").stages[0].push).not.toBe(true);
  await sw.click();
  await expect(sw).toBeChecked();
  await mini.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => (await callsTo(page, "framework_save")).length).toBe(2);
  expect((await savedFramework(page)).workflows.find((w: any) => w.name === "Mini").stages[0].push).toBe(true);
  await sw.click();
  await expect(sw).not.toBeChecked();
  await mini.getByRole("button", { name: "Lưu quy trình" }).click();
  await expect.poll(async () => (await callsTo(page, "framework_save")).length).toBe(3);
  expect((await savedFramework(page)).workflows.find((w: any) => w.name === "Mini").stages[0].push).not.toBe(true);
});

test("the Framework handed to a host has push true on a stage that ends in a push and no push key on any other", async ({ page }) => {
  const base = SEED_WORKFLOWS[0];
  const last = base.stages.length - 1;
  const workflows = [{ ...base, stages: base.stages.map((s, i) => (i === last ? { ...s, push: true } : s)) }];
  const fw = { version: 1, roles: SEED_ROLES, workflows, bindings: [] };
  await boot(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [], framework: JSON.stringify(fw) } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "framework_import")).length).toBe(1);
  const sent = (await callsTo(page, "framework_import"))[0].args.import.workflows[0];
  expect(sent.stages.slice(0, last).every((s: any) => !("push" in s))).toBe(true);
  expect(sent.stages[last].push).toBe(true);
});

// states of AC11 and the notes of the dialog that the first spec left out

test("a gate that is pushing shows the pushing state in the footer and the dialog, with no decision or retry button", async ({ page }) => {
  const g = stagePushGate({ state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" }, { pushing: true });
  const view = await openRun(page, [g]);
  await expect(view.getByTestId("push-gate-status")).toContainText("Host đang push…");
  const dialog = await openDialog(page, view);
  await expect(dialog).toContainText("Host đang push…");
  for (const name of ["Duyệt push", "Từ chối", "Thử lại", "Kiểm tra lại"]) await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(dialog.getByTestId("push-gate-title")).toBeDisabled();
});

test("a rejected push gate says so in the footer and the dialog, which offers no decision", async ({ page }) => {
  const view = await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page, view);
  await hostChanges(page, "gate.decided", stagePushGate({ state: "rejected", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" }));
  await expect(dialog).toContainText("Đã từ chối. Nhánh vẫn ở máy này");
  await expect(view.getByTestId("push-gate-status")).toContainText("Đã từ chối push");
  for (const name of ["Duyệt push", "Từ chối", "Thử lại", "Kiểm tra lại"]) await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a rejected push gate of a remote host says the branch stays on that host", async ({ page }) => {
  const g = stagePushGate();
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
    remote: { h1: { workflows: [], runs: [run("Remote run")], gates: [g] } },
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-h1/wr-1").click();
  const dialog = await openDialog(page, view);
  const rejected = stagePushGate({ state: "rejected", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" });
  await hostChanges(page, "gate.decided", rejected, "h1");
  await expect(dialog).toContainText("Đã từ chối. Nhánh vẫn ở host này");
});

test("a host that is not connected shows why, and the dialog sends no decision, retry or edit", async ({ page }) => {
  const g = stagePushGate();
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
    remote: { h1: { workflows: [], runs: [run("Remote run")], gates: [g] } },
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-h1/wr-1").click();
  const dialog = await openDialog(page, view);
  await expect(dialog.getByTestId("push-gate-offline")).toHaveCount(0);
  await emit(page, "host-state", { hostId: "h1", state: "lost" });
  await expect(dialog.getByTestId("push-gate-offline")).toContainText("Build box");
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Từ chối", exact: true })).toBeDisabled();
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
  // the connection returns: the buttons work again
  await emit(page, "host-state", { hostId: "h1", state: "connected" });
  await expect(dialog.getByTestId("push-gate-offline")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toBeEnabled();
});

test("a failed read of the gates keeps the last known push gate and its button and says so; the next good read clears the note", async ({ page }) => {
  const view = await openRun(page, [stagePushGate()]);
  await expect(view.getByTestId("push-gate-stale")).toHaveCount(0);
  await setFake(page, { gateListError: "timed out" });
  await emit(page, "task-event", { kind: "gate.updated", task, execution: null });
  await expect(view.getByTestId("push-gate-stale")).toBeVisible();
  const open = view.getByTestId("run-stage-ship").getByRole("button", { name: "Xem và duyệt push" });
  await expect(open).toBeVisible();
  // the kept gate still opens and shows its content
  await open.click();
  await expect(page.getByTestId("push-gate-commits")).toContainText("Fix the login redirect");
  await page.keyboard.press("Escape");
  await setFake(page, { gateListError: "" });
  await emit(page, "task-event", { kind: "gate.updated", task, execution: null });
  await expect(view.getByTestId("push-gate-stale")).toHaveCount(0);
  await expect(open).toBeVisible();
});

test("a failed push gate keeps its Thử lại button while the read of the gates fails", async ({ page }) => {
  const failed = stagePushGate(
    { state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" },
    { error: "the host could not push: no gh login" },
  );
  const view = await openRun(page, [failed]);
  await setFake(page, { gateListError: "timed out" });
  await emit(page, "task-event", { kind: "gate.updated", task, execution: null });
  await expect(view.getByTestId("push-gate-stale")).toBeVisible();
  const dialog = await openDialog(page, view);
  await expect(dialog.getByTestId("push-gate-error")).toContainText("no gh login");
  await dialog.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_push_retry")).length).toBe(1);
});

test("the dialog says the gate is gone when the open gate leaves the list, and Đóng closes it", async ({ page }) => {
  const view = await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page, view);
  await setFake(page, { wfGates: [] });
  await emit(page, "task-event", { kind: "gate.updated", task, execution: null });
  await expect(dialog.getByTestId("push-gate-gone")).toContainText("Gate không còn.");
  await expect(dialog.getByRole("button", { name: "Duyệt push", exact: true })).toHaveCount(0);
  // the dialog has the corner X and the footer button, both named Đóng: the footer one is the last
  await dialog.getByRole("button", { name: "Đóng", exact: true }).last().click();
  await expect(dialog).toHaveCount(0);
  expect(await callsTo(page, "gate_decide")).toHaveLength(0);
});

test("typed title and body stay when an event changes neither rev nor text hash, and are replaced with a notice when the host changes either", async ({
  page,
}) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  const title = dialog.getByTestId("push-gate-title");
  const body = dialog.getByTestId("push-gate-body");
  await title.fill("My unsaved title");
  await body.fill("My unsaved body");
  // the same rev and text hash, other facts (more commits): the text the user typed stays, with no notice
  await hostChanges(page, "gate.updated", stagePushGate({}, { total: 61, commits: [{ hash: "fff0000", subject: "One more commit", author: "Dee" }] }));
  await expect(dialog.getByTestId("push-gate-commits")).toContainText("One more commit");
  await expect(title).toHaveValue("My unsaved title");
  await expect(body).toHaveValue("My unsaved body");
  await expect(dialog.getByTestId("push-gate-notice")).toHaveCount(0);
  // the host changes the text (rev and text hash move): the fields show the host's text and the dialog says so
  await hostChanges(page, "gate.updated", stagePushGate({}, { rev: 1, textHash: "th-new", title: "Host title", body: "Host body" }));
  await expect(title).toHaveValue("Host title");
  await expect(body).toHaveValue("Host body");
  await expect(dialog.getByTestId("push-gate-notice")).toContainText("Nội dung đã đổi trên host. Xem lại trước khi duyệt.");
});

// the Review box ("Tạo PR") of a Task: the address the user saw is the address sent back

const reviewTask = {
  id: "tk-1",
  title: "Fix login",
  prompt: "Fix the login form",
  cwd: "/w/app",
  repo: null,
  desired: "active",
  observed: "succeeded",
  createdAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
  legacy: null,
};
const reviewOf = (more: Record<string, unknown> = {}) => ({
  cwd: "/w/app",
  branch: "main",
  base: "origin/main",
  bases: ["origin/main"],
  onBase: true,
  blocked: null,
  ahead: 0,
  files: [{ path: "src/login.ts", status: "M", added: 3, removed: 1, committed: false, uncommitted: true }],
  forge: "github",
  stamp: "s1",
  ...more,
});
async function openReview(page: Page, review: any) {
  await boot(page, { hostTasks: [reviewTask], review, reviewMade: { url: "https://github.com/o/r/pull/7", branch: "ikt/fix-login" } } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  const view = page.getByTestId("host-tasks");
  await view.getByTestId("task-tk-1").click();
  await view.getByRole("button", { name: "Xem thay đổi" }).click();
  return page.getByTestId("task-review");
}

test("the review box shows the host's redacted push address and sends the same string back when the PR is made", async ({ page }) => {
  const dlg = await openReview(page, reviewOf({ remote: "https://github.com/o/r.git" }));
  await expect(dlg.getByTestId("review-remote")).toContainText("https://github.com/o/r.git");
  await expect(dlg).not.toContainText("tok@");
  await dlg.getByRole("button", { name: "Tạo PR…" }).click();
  await dlg.getByRole("button", { name: "Tạo PR", exact: true }).click();
  await expect(dlg).toContainText("Đã tạo PR từ nhánh ikt/fix-login.");
  expect((await callsTo(page, "host_review_pr_create"))[0].args).toMatchObject({ task: "tk-1", stamp: "s1", remote: "https://github.com/o/r.git" });
});

test("a review from a host that sends no push address shows none and sends no remote", async ({ page }) => {
  const dlg = await openReview(page, reviewOf());
  await expect(dlg.getByTestId("review-remote")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Tạo PR…" }).click();
  await dlg.getByRole("button", { name: "Tạo PR", exact: true }).click();
  await expect(dlg).toContainText("Đã tạo PR từ nhánh ikt/fix-login.");
  expect((await callsTo(page, "host_review_pr_create"))[0].args).not.toHaveProperty("remote");
});

// V1-4, AC35: an approved gate with `pushed` set, not pushing, no error is done whatever its address says; the link shows only for an http(s) address.
test("a done push gate shows its done message, and its link only when it has an address", async ({ page }) => {
  await openRun(page, [stagePushGate()]);
  const dialog = await openDialog(page);
  const done = (push: Record<string, any>) =>
    hostChanges(
      page,
      "gate.pushed",
      stagePushGate(
        { state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" },
        { pushed: "abc1234def5678abc1234def5678abc1234def56", pushing: false, ...push },
      ),
    );
  // no address at all, then an empty one, then one that is not http(s): the message, never a link
  for (const push of [{}, { url: "" }, { url: "javascript:alert(1)" }]) {
    await done(push);
    await expect(dialog.getByTestId("push-gate-done")).toBeVisible();
    await expect(dialog.getByTestId("push-gate-link")).toHaveCount(0);
  }
  expect(await callsTo(page, "plugin:opener|open_url")).toEqual([]);
  // an https address: both, and the link opens exactly that address
  const url = "https://github.com/acme/app/pull/7";
  await done({ url });
  await expect(dialog.getByTestId("push-gate-done")).toBeVisible();
  await dialog.getByTestId("push-gate-link").click();
  await expect.poll(async () => (await callsTo(page, "plugin:opener|open_url")).length).toBe(1);
  expect((await callsTo(page, "plugin:opener|open_url"))[0].args).toMatchObject({ url });
});

// ---- a push that waits, however old it is (IKE-373)

/** The run's failed push, behind 16 gates approved after it. The host lists the newest first. */
const buriedPush = () => [
  ...Array.from({ length: 16 }, (_, i) => ({
    id: `gt-new-${i}`,
    taskId: `tk-other-${i}`,
    kind: "before_run",
    state: "approved",
    execution: null,
    createdAt: "2026-12-10T11:00:00Z",
    decidedAt: "2026-12-10T11:00:00Z",
    decidedBy: "desktop",
  })),
  stagePushGate({ state: "approved", decidedBy: "desktop", decidedAt: "2026-12-10T10:05:00Z" }, { error: "the host could not push: no gh login" }),
];
/** What the host says when another gate of it was decided: the page reads the gates again. */
const otherGateDecided = (page: Page) => emit(page, "task-event", { kind: "gate.decided", task, execution: null });
const seeButton = (view: Locator) => view.getByTestId("run-stage-ship").getByTestId("push-gate-footer").getByRole("button", { name: "Xem push", exact: true });

test("AC236: a failed push behind 16 newer approved gates marks its run Chờ bạn with Xem push, also after another gate event, and is retried by its id", async ({
  page,
}) => {
  const view = await openRun(page, buriedPush());
  await expect(view.getByTestId("run-wr-1")).toContainText("Chờ bạn");
  await expect(seeButton(view)).toBeVisible();
  // the host's error changes before the event: the new words show only if the reads after it found this gate again
  await page.evaluate(() => ((window as any).__fake.state.wfGates.at(-1).push.error = "the second try failed"));
  await otherGateDecided(page);
  const dialog = await openDialog(page, view);
  await expect(dialog.getByTestId("push-gate-error")).toContainText("the second try failed");
  await dialog.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "gate_push_retry")).map((c) => c.args)).toEqual([{ id: "gt-1" }]);
  // a lookup by role does not see the page behind an open dialog
  await page.keyboard.press("Escape");
  await expect(seeButton(view)).toBeVisible();
});

for (const [what, cmd, arg] of [
  ["the read of the run's gate", "gate_list", "task"],
  ["the read of the running runs", "wfrun_list", "state"],
] as const) {
  test(`AC238: when ${what} fails, Quy trình keeps the old push and says that it is an old read`, async ({ page }) => {
    const view = await openRun(page, buriedPush());
    await expect(seeButton(view)).toBeVisible();
    await expect(view.getByTestId("push-gate-stale")).toHaveCount(0);
    await refuseCalls(page, cmd, arg, "timed out");
    await otherGateDecided(page);
    await expect(view.getByTestId("push-gate-stale")).toHaveText("Chưa đọc được gate mới nhất; đây là lần đọc trước.");
    await expect(seeButton(view)).toBeVisible();
    await expect(view.getByTestId("run-wr-1")).toContainText("Chờ bạn");
    await refuseCalls(page, cmd, arg, null);
    await otherGateDecided(page);
    await expect(view.getByTestId("push-gate-stale")).toHaveCount(0);
    await expect(seeButton(view)).toBeVisible();
  });
}

test("IKE-373: in Quy trình a slower, older read of the gates never overwrites a newer one", async ({ page }) => {
  const view = await openRun(page, buriedPush());
  const dialog = await openDialog(page, view);
  const error = dialog.getByTestId("push-gate-error");
  await expect(error).toContainText("no gh login");
  // from here on a read of the gates takes its answer at once and hands it over only when the test says so
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__held = [];
    w.__hold = true;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any, options: any) => {
      if (cmd !== "gate_list" || !w.__hold) return invoke(cmd, args, options);
      const answer = invoke(cmd, args, options).then((v: unknown) => structuredClone(v));
      return new Promise((done) => w.__held.push(() => answer.then(done)));
    };
  });
  await otherGateDecided(page);
  // the pending ones, the newest 15 approved and the one of the running run
  await expect.poll(() => page.evaluate(() => (window as any).__held.length)).toBeGreaterThanOrEqual(3);
  await page.evaluate(() => {
    const w = window as any;
    w.__hold = false;
    w.__fake.state.wfGates.at(-1).push.error = "the second try failed";
  });
  await otherGateDecided(page);
  await expect(error).toContainText("the second try failed");
  // the older read answers at last, and the page is given a frame to show it
  await page.evaluate(async () => {
    for (const give of (window as any).__held) await give();
    await new Promise((shown) => requestAnimationFrame(() => setTimeout(shown, 0)));
  });
  await expect(error).toContainText("the second try failed");
});

// V4-5 (AC43): the checks of a stage in the run's view, and the note of a gate whose content a check fixer changed.

const checked = (checks: any[], more: Record<string, unknown> = {}) => ({ ...stage("ship", "Push"), state: "failed", checks, ...more });
const checkRow = {
  id: "ck-1",
  name: "test",
  command: "npm test",
  state: "failed",
  askedAt: "2026-12-10T10:00:00Z",
  startedAt: "2026-12-10T10:00:00Z",
  endedAt: "2026-12-10T10:00:05Z",
  exitCode: 1,
  output: "1 test failed",
};

test("a stage lists its checks with their words, and asks the output only when a check is opened", async ({ page }) => {
  const checks = [
    { name: "test", state: "failed", id: "ck-1", exitCode: 1, fenced: false, flagged: ["package.json"] },
    { name: "lint", state: "never" },
    { name: "build", state: "stale", id: "ck-gone" },
  ];
  const view = await openRun(page, [], { checkRunsById: { "ck-1": checkRow }, records: { local: {} } } as any, [
    checked(checks, { checkFixes: ["tk-f1", "tk-f2"] }),
  ]);
  const ship = view.getByTestId("run-stage-ship");
  const first = ship.getByTestId("stage-check-test");
  await expect(first).toContainText("Không đạt");
  await expect(first).toContainText("Mã thoát 1");
  await expect(first).toContainText("Không rào");
  await expect(first).toContainText("Tác tử đã sửa package.json: nó quyết định kiểm tra chạy gì.");
  await expect(ship.getByTestId("stage-check-lint")).toContainText("Chưa chạy");
  await expect(ship.getByTestId("stage-check-lint").locator("summary")).toHaveCount(0);
  await expect(ship).toContainText("Sửa kiểm tra 2");
  expect(await callsTo(page, "host_check_get")).toHaveLength(0);

  // by keyboard
  await first.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(first.getByRole("group", { name: "Đầu ra" })).toHaveText("1 test failed");
  await expect(first).toContainText("npm test");
  // only the opened one (the dev build runs an effect twice)
  expect([...new Set((await callsTo(page, "host_check_get")).map((c) => c.args.args.id))]).toEqual(["ck-1"]);

  const gone = ship.getByTestId("stage-check-build");
  await expect(gone).toContainText("Cũ");
  await gone.locator("summary").click();
  await expect(gone).toContainText("Đầu ra không còn được giữ.");
});

test("an output that cannot be read says why and is asked again with Thử lại", async ({ page }) => {
  const view = await openRun(page, [], { checkRunsById: { "ck-1": checkRow } } as any, [checked([{ name: "test", state: "failed", id: "ck-1" }])]);
  await refuseCalls(page, "host_check_get", "args", "host went away");
  const row = view.getByTestId("stage-check-test");
  await row.locator("summary").click();
  await expect(row.getByRole("alert")).toContainText("Không đọc được kết quả kiểm tra: host went away");
  await refuseCalls(page, "host_check_get", "args", null);
  await row.getByRole("button", { name: "Thử lại" }).click();
  await expect(row.getByRole("group", { name: "Đầu ra" })).toHaveText("1 test failed");
});

test("a run without checks draws no check list", async ({ page }) => {
  const view = await openRun(page, []);
  await expect(view.getByTestId("run-stage-ship")).toBeVisible();
  await expect(view.getByRole("list", { name: "Kiểm tra" })).toHaveCount(0);
});

const FIXED = "Người sửa đã đổi tệp sau khi các bước chạy xong.";
const DECIDING = "Trong các tệp đã đổi có tệp quyết định kiểm tra chạy gì.";

test("both kinds of gate say that a check fixer changed files, where they are approved", async ({ page }) => {
  const plain: any = stagePushGate({ id: "gt-2", stage: "check", label: "Approve the build", checkFix: { deciding: true } });
  delete plain.push;
  const view = await openRun(page, [stagePushGate({ checkFix: { deciding: false } }), plain], {}, [stage("check", "Check"), stage("ship", "Push")]);
  const inline = view.getByTestId("run-stage-check").getByTestId("gate-check-fix");
  await expect(inline).toContainText(FIXED);
  await expect(inline).toContainText(DECIDING);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("push-gate-check-fix")).toContainText(FIXED);
  await expect(dialog.getByTestId("push-gate-check-fix")).not.toContainText(DECIDING);
});

test("a run that failed on a check offers to run the stage's checks again", async ({ page }) => {
  const failed = {
    ...run("Ship it", [checked([{ name: "test", state: "failed", id: "ck-1" }])]),
    state: "failed",
    failedChecks: ["test"],
    settings: { runtime: "claude" },
  };
  const view = await openRun(page, [], { wfRuns: [failed] } as any);
  await expect(view.getByRole("button", { name: "Chạy lại kiểm tra giai đoạn" })).toBeVisible();
  await expect(view.getByRole("button", { name: "Chạy tiếp từ bước hỏng" })).toHaveCount(0);
});

// the host pushes `wfrun.updated` when the row of a stage's check moves (R10)
const moved = async (page: Page, stages: any[]) => {
  const next = { ...run("Ship it", stages) };
  await setFake(page, { wfRuns: [next] } as any);
  await emit(page, "task-event", { kind: "wfrun.updated", task: {}, execution: null, run: next });
};
const one = (state: string) => [checked([{ name: "test", state, id: "ck-1" }], { state: "running" })];

test("a check's word and its open output are read again on wfrun.updated", async ({ page }) => {
  const view = await openRun(page, [], { checkRunsById: { "ck-1": checkRow } } as any, one("waiting"));
  const row = view.getByTestId("stage-check-test");
  await expect(row).toContainText("Chờ chạy");
  await row.locator("summary").click();
  await expect(row.getByRole("group", { name: "Đầu ra" })).toHaveText("1 test failed");
  await setFake(page, { checkRunsById: { "ck-1": { ...checkRow, output: "all passed" } } } as any);
  await moved(page, one("passed"));
  await expect(row).toContainText("Đạt");
  await expect(row.getByRole("group", { name: "Đầu ra" })).toHaveText("all passed");
});

test("the run is read one at a time, so an older answer never stands over a newer one", async ({ page }) => {
  const view = await openRun(page, [], {}, one("waiting"));
  const row = view.getByTestId("stage-check-test");
  await expect(row).toContainText("Chờ chạy");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) => {
      if (c !== "wfrun_get" || w.__late) return invoke(c, a, o);
      const answer = invoke(c, a, o);
      return new Promise((done) => (w.__late = () => done(answer)));
    };
  });
  await moved(page, one("waiting"));
  await expect.poll(() => page.evaluate(() => !!(window as any).__late)).toBe(true);
  await moved(page, one("running"));
  await page.waitForTimeout(200);
  await expect(row).toContainText("Chờ chạy");
  await page.evaluate(() => (window as any).__late());
  await expect(row).toContainText("Đang chạy");
});

test("a host that is gone or stopping is said as not ready, and Thử lại keeps the keyboard in the check", async ({ page }) => {
  const view = await openRun(page, [], { checkRunsById: { "ck-1": checkRow } } as any, one("failed"));
  await refuseCalls(page, "host_check_get", "args", { code: "host_stopping", message: "x" } as any);
  const row = view.getByTestId("stage-check-test");
  await row.locator("summary").click();
  await expect(row.getByRole("status")).toContainText("Host chưa sẵn sàng.");
  await expect(row.getByRole("alert")).toHaveCount(0);
  await refuseCalls(page, "host_check_get", "args", null);
  await row.getByRole("button", { name: "Thử lại" }).press("Enter");
  await expect(row.getByRole("group", { name: "Đầu ra" })).toHaveText("1 test failed");
  await expect(row.locator("summary")).toBeFocused();
});

test("a remote host that is not connected is sent no host_check_get", async ({ page }) => {
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    wfRuns: [],
    hosts: [{ id: "h1", name: "Build box", destination: "me@build.example" }],
    remote: { h1: { workflows: [], runs: [run("Remote run", one("failed"))], gates: [] } },
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  await page.getByTestId("run-h1/wr-1").click();
  const row = page.getByTestId("stage-check-test");
  await expect(row).toBeVisible();
  await emit(page, "host-state", { hostId: "h1", state: "lost" });
  await row.locator("summary").click();
  await expect(row.getByRole("status")).toHaveText("Host chưa sẵn sàng.");
  expect(await callsTo(page, "host_check_get")).toHaveLength(0);
});

test("an unknown state word reads as Không chạy, and hidden characters in a name are seen", async ({ page }) => {
  const view = await openRun(page, [], {}, [
    checked([
      { name: "a", state: "toString" },
      { name: "b", state: "later" },
      { name: "te\u200dst", state: "failed" },
    ]),
  ]);
  await expect(view.getByTestId("stage-check-a")).toContainText("Không chạy");
  await expect(view.getByTestId("stage-check-b")).toContainText("Không chạy");
  await expect(view.getByRole("list", { name: "Kiểm tra" })).toContainText("te⟨U+200D⟩st");
});

test("Trang chủ names the checks a run failed on, with nothing hidden in them", async ({ page }) => {
  const failed = { ...run("Ship it"), state: "failed", endedAt: new Date().toISOString(), failedChecks: ["te\u200dst", "lint"] };
  await boot(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [failed] } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Trang chủ" }).click();
  await expect(page.getByText("Quy trình · Kiểm tra chưa đạt: te⟨U+200D⟩st, lint")).toBeVisible();
});

test("the question of a run that failed on checks speaks of checks, not of a failed step", async ({ page }) => {
  const manual = { ...checked([{ name: "test", state: "failed" }]), manual: true };
  const failed = { ...run("Ship it", [manual]), state: "failed", failedChecks: ["test"], settings: { runtime: "claude" } };
  const view = await openRun(page, [], { wfRuns: [failed] } as any);
  await view.getByRole("button", { name: "Chạy lại kiểm tra giai đoạn" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("resume-what")).toContainText("những kiểm tra của giai đoạn chưa được tính là đạt");
  await expect(dialog).not.toContainText("Bước hỏng");
  await expect(dialog).toContainText("hai lần chạy có thể ghi đè lên nhau");
  await expect(dialog).not.toContainText("đánh dấu xong");
});

test("at the smallest window the buttons of a run stay inside it, clear of the title, and a long title shortens", async ({ page }) => {
  const long = "Ship the export of every report to the new storage before the release";
  const failed = (name: string, id: string) => ({
    ...run(name, [checked([{ name: "test", state: "failed", id: "ck-1" }])]),
    id,
    state: "failed",
    failedChecks: ["test"],
    settings: { runtime: "claude" },
  });
  const view = await openRun(page, [], { wfRuns: [failed("Ship it", "wr-1"), failed(long, "wr-2"), { ...run(long), id: "wr-3" }] } as any);
  await page.setViewportSize({ width: 920, height: 560 });
  for (const [id, name, buttons] of [
    ["wr-1", "Ship it", ["Chạy lại kiểm tra giai đoạn", "Chạy lại từ đầu", "Xóa lần chạy"]],
    ["wr-2", long, ["Chạy lại kiểm tra giai đoạn", "Chạy lại từ đầu", "Xóa lần chạy"]],
    ["wr-3", long, ["Hủy lần chạy"]],
  ] as const) {
    await view.getByTestId(`run-${id}`).click();
    const title = view.getByRole("heading", { level: 2 });
    await expect(title).toHaveText(name);
    await expect(title).toHaveAttribute("title", name);
    expect(await title.evaluate((e) => e.scrollWidth > e.clientWidth), `${id}: only the long title is cut`).toBe(name === long);
    const head = (await title.boundingBox())!;
    for (const label of buttons) {
      const box = (await view.getByRole("button", { name: label, exact: true }).boundingBox())!;
      expect(box.x + box.width, `${id}: ${label} is inside the window`).toBeLessThanOrEqual(920);
      const apart = box.x >= head.x + head.width || box.x + box.width <= head.x || box.y >= head.y + head.height || box.y + box.height <= head.y;
      expect(apart, `${id}: ${label} is clear of the title`).toBe(true);
    }
  }
});

test("in English a skipped stage reads Skipped, and the key of the Inbox button still reads Dismiss", async ({ page }) => {
  // one Vietnamese key holds one English word: the state has its own, apart from the button
  expect(translate("en", "Bỏ qua")).toBe("Dismiss");
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [run("Ship it", [{ ...stage("docs", "Docs"), state: "skipped" }])] } as any);
  const w = (s: string) => translate("en", s);
  await page
    .getByRole("group", { name: w("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: w("Cách xem"), exact: true })
    .getByRole("button", { name: w("Quy trình"), exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  await expect(view.getByTestId("run-stage-docs")).toContainText("Skipped", { timeout: 2000 });
  await expect(view.getByTestId("run-stage-docs")).not.toContainText("Dismiss");
});
