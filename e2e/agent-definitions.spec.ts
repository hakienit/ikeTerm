import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import type { Role } from "../src/lib/framework";
import { translate } from "../src/lib/translate";

// V2-6 (IKE-346), docs/v2-agent-definitions-spec.md 21.5 and 22.5: the Role editor edits the agent definition of the host's Role, against the mock of
// the host (`agentDefs`, `hostRoles` in e2e/mock.ts). Written from the criteria and the contract of 22.5, not from the screen's code. Each test name starts
// with the proposal of 21.5 where there is one. A test that waits for a call waits with `expect.poll` and a deadline, never with a sleep; "nothing is sent"
// is read after a later signal (a closed dialog, a call that did come). Under StrictMode a read may run twice, so a test never counts reads, only the writes.

test.use({ timezoneId: "UTC" });

// ---- the words of the screen (22.2, 22.4, 22.5). The field labels are the architect's proposals ("the engineer may improve them"): one table, one edit.
const L = {
  region: "Định nghĩa agent",
  summary: "Agent được phép",
  sentence: "Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì.",
  hint: "Đừng dán khóa API, mật khẩu hay token vào đây.",
  runtime: "Runtime",
  modes: "Cách chạy",
  model: "Trần model",
  permission: "Chế độ quyền",
  allow: "Công cụ được dùng",
  deny: "Công cụ không bao giờ dùng",
  turns: "Số lượt tối đa",
  cost: "Chi phí tối đa (USD)",
  seconds: "Thời gian tối đa (giây)",
  prompt: "Lời nhắc hệ thống",
  memory: "Bộ nhớ",
  delegation: "Giao lại việc",
  output: "Mẫu đầu ra",
  evaluation: "Cách đánh giá",
  healed: "Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi.",
  elsewhere: "Định nghĩa đã đổi ở nơi khác:",
  rowOnly: "Role này không còn trong Desktop: ở đây chỉ dừng hoặc chấm dứt được.",
  // the three run modes are the wire's words; their labels are not fixed by the spec, so each is found by the word
  mode: { terminal: /terminal/i, headless: /headless/i, interactive: /interactive/i },
};
const FIELDS = [
  ...[
    "runtime",
    "ceiling.modes",
    "ceiling.model",
    "ceiling.permissionModes",
    "ceiling.allow",
    "ceiling.deny",
    "budget.maxTurns",
    "budget.maxBudgetUsd",
    "budget.maxSeconds",
  ].map((name) => ({ name, bound: true })),
  ...["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"].map((name) => ({
    name,
    bound: false,
  })),
];

// ---- fixtures
const role = (id: string) => SEED_ROLES.find((r) => r.id === id)!;
/** What `framework_import` sends for a Role (`hostImport` in src/lib/workflows.ts, copied: an empty model or effort is none, an undefined field is left out). */
const shape = (r: Role) =>
  Object.fromEntries(
    Object.entries({
      id: r.id,
      name: r.name,
      summary: r.summary,
      instruction: r.instruction,
      model: r.model || undefined,
      effort: r.effort || undefined,
      mcp: r.mcp,
      avoidMcp: r.avoidMcp,
      inputs: r.inputs,
      outputs: r.outputs,
      done: r.done,
      keys: r.keys,
      skills: r.skills?.map((x) => ({ scope: x.scope, name: x.name })),
      builtin: r.builtin,
    }).filter(([, v]) => v !== undefined),
  );
/** The Role as the host holds it when it is equal to the Desktop's. */
const sendable = (id: string, over: Record<string, unknown> = {}) => ({ ...shape(role(id)), ...over });
const HOST_ROLES = ["po", "qa", "tester"].map((id) => sendable(id));
const LIMITS = {
  runtime: "claude",
  ceiling: { modes: ["headless"], model: "sonnet", permissionModes: ["plan"], allow: ["Read"], deny: ["Bash(rm:*)"] },
  budget: { maxTurns: 20, maxBudgetUsd: 1.5, maxSeconds: 600 },
};
const STAMP = "2026-12-18T09:00:00Z";
/** A stored record; `state: "draft"` with these limits and a Role that has an instruction reads Đã cấu hình. */
const record = (id: string, over: Record<string, unknown> = {}) => ({
  role: id,
  version: 4,
  state: "draft",
  limits: LIMITS,
  notes: {},
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});
const available = (id: string, over: Record<string, unknown> = {}) =>
  record(id, { state: "available", decidedBy: "desktop", deciderId: "fp-1", decidedAt: "2026-12-19T08:30:00Z", ...over });
const paused = (id: string, over: Record<string, unknown> = {}) => available(id, { state: "paused", ...over });
/** The request's `limits` as the page sends it: every key present, `[]` for an empty list and `null` for an unset value (22.5). */
const filled = (l: any) => ({
  runtime: l.runtime,
  ceiling: {
    modes: l.ceiling?.modes ?? [],
    model: l.ceiling?.model ?? null,
    permissionModes: l.ceiling?.permissionModes ?? [],
    allow: l.ceiling?.allow ?? [],
    deny: l.ceiling?.deny ?? [],
  },
  budget: { maxTurns: l.budget?.maxTurns ?? null, maxBudgetUsd: l.budget?.maxBudgetUsd ?? null, maxSeconds: l.budget?.maxSeconds ?? null },
});

// ---- the page
async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, { hostRoles: HOST_ROLES, agentDefs: { agents: [] }, ...fake });
  await page.addInitScript(() => localStorage.getItem("iketerm.agentsLayout") ?? localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: 10_000 }).toBeGreaterThan(0);
}
/** Settings > Framework > Role: the first Role (Product Owner, id `po`) is the one the editor shows. */
async function openRoles(page: Page, fake: Fake = {}) {
  await boot(page, fake);
  await page.getByRole("button", { name: "Cài đặt" }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
}
const editor = (page: Page, name = "Product Owner") => page.getByRole("region", { name, exact: true });
const section = (page: Page) => page.getByRole("region", { name: L.region, exact: true });
const summary = (page: Page) => page.getByRole("region", { name: L.summary, exact: true });
const pickRole = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
const field = (s: Locator, label: string) => s.getByLabel(label, { exact: true });
const btn = (s: Locator | Page, name: string) => s.getByRole("button", { name, exact: true });
/** The in-app confirm dialog (Hủy first, OK second): answers it and returns its text. */
async function answer(page: Page, ok: boolean) {
  const dialog = page.locator("[data-confirm]");
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  await dialog
    .getByRole("button")
    .nth(ok ? 1 : 0)
    .click();
  await expect(dialog).toHaveCount(0);
  return text;
}
/** Opens "Chưa dùng" with the owner's click and returns its content (found through the trigger's own `aria-controls`). */
async function openUnused(s: Locator) {
  const trigger = s.getByRole("button", { name: /^Chưa dùng/ });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  return s.locator(`[id="${await trigger.getAttribute("aria-controls")}"]`);
}

// ---- what the mock recorded
const SENDS = ["host_agent_def_save", "host_agent_def_move", "role_save"];
const named = (page: Page, cmds: string[]) =>
  page.evaluate((c) => (window as any).__fake.calls.filter((x: any) => c.includes(x.cmd)).map((x: any) => x.cmd), cmds);
const count = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;
/** Waits (with a deadline) until `cmd` was called `n` times. */
const calledTimes = (page: Page, cmd: string, n: number) => expect.poll(() => count(page, cmd), { timeout: 8_000, message: cmd }).toBe(n);
const calledMore = (page: Page, cmd: string, than: number) => expect.poll(() => count(page, cmd), { timeout: 8_000, message: cmd }).toBeGreaterThan(than);
const noSends = async (page: Page) => expect(await named(page, SENDS)).toEqual([]);
const lastArgs = async (page: Page, cmd: string) => (await callsTo(page, cmd)).at(-1)!.args;
/** The text the screen holds that a reader sees: what is written, and what is in the placeholder, the name and the title of a control. */
const strings = (l: Locator) =>
  l.evaluate((el) =>
    [
      (el as HTMLElement).innerText,
      ...[...el.querySelectorAll("[placeholder],[aria-label],[title]")].flatMap((e) =>
        ["placeholder", "aria-label", "title"].map((a) => e.getAttribute(a) ?? ""),
      ),
    ].join("\n"),
  );
/** Another window changes the host's record (the mock's fixture is the host's store): a patch, merged into the record of `id`. */
const patchAgent = (page: Page, id: string, patch: Record<string, unknown>) =>
  page.evaluate(
    ([r, p]) =>
      Object.assign(
        (window as any).__fake.state.agentDefs.agents.find((a: any) => a.role === r),
        p,
      ),
    [id, patch] as const,
  );
const NARROWED = { limits: { ...LIMITS, budget: { ...LIMITS.budget, maxTurns: 5 } }, version: 5 };
/** Clicks, waits for the re-read that follows every write (22.3), and only then lets the caller count the writes. */
async function clickThenReread(page: Page, click: Locator, list = "host_agent_def_list") {
  const before = await count(page, list);
  await click.click();
  await calledMore(page, list, before);
}

// =====================================================================================================================================================
// The cap and the old screen

for (const [name, e] of [
  ["host_too_old", { code: "host_too_old", message: "this host has no agent definitions" }],
  ["not_local", { code: "not_local", message: "this is another machine's host" }],
  ["host_too_old with another message", { code: "host_too_old", message: "một câu hoàn toàn khác, không nhắc gì tới host" }],
] as const) {
  test(`a host without agent definitions shows the Roles screen as before (${name})`, async ({ page }) => {
    await openRoles(page, { agentDefs: undefined, agentDefsError: e });
    await calledMore(page, "host_agent_def_list", 0);
    // the Role form works as before: the save goes to the Desktop's own file, and nothing else is asked of the host
    const po = editor(page);
    await po.getByLabel("Chỉ dẫn").fill("v2");
    await po.getByRole("button", { name: "Lưu role" }).click();
    await calledTimes(page, "framework_save", 1);
    await expect(section(page)).toHaveCount(0);
    await expect(summary(page)).toHaveCount(0);
    await expect(po.getByRole("alert")).toHaveCount(0);
    await expect(po.getByRole("status")).toHaveCount(0);
    for (const b of ["Tạo định nghĩa", "Đưa lên host", "Thử lại"]) await expect(btn(page, b)).toHaveCount(0);
    await expect(page.getByText(L.hint)).toHaveCount(0);
    expect(await named(page, ["role_list", ...SENDS])).toEqual([]);
  });
}

test("the definition section says when it is loading, failed or empty: loading, then the empty state", async ({ page }) => {
  await openRoles(page, { agentDefsDelayMs: 1500 });
  await expect(section(page).getByRole("status")).toBeVisible();
  await expect(btn(section(page), "Tạo định nghĩa")).toBeVisible({ timeout: 10_000 });
  await expect(section(page).getByRole("status")).toHaveCount(0);
});

for (const code of ["forbidden", "no_host", "proto_mismatch", "internal"]) {
  test(`the definition section says when it is loading, failed or empty: ${code} shows a line with a retry and leaves the Role form usable`, async ({
    page,
  }) => {
    const message = `the host said ${code}`;
    await openRoles(page, { agentDefs: undefined, agentDefsError: { code, message } });
    const s = section(page);
    await expect(s.getByRole("alert")).toBeVisible();
    await expect(btn(s, "Thử lại")).toBeVisible();
    if (code === "forbidden") {
      // the host's text, and where to fix it: Cài đặt > Agent > "Desktop được nhận"
      await expect(s.getByRole("alert")).toContainText(message);
      await expect(s).toContainText("Desktop được nhận");
    }
    // the Role form stays usable, and nothing is asked of the host's Roles
    await editor(page).getByLabel("Chỉ dẫn").fill("v2");
    await expect(editor(page).getByRole("button", { name: "Lưu role" })).toBeEnabled();
    expect(await named(page, ["role_list", ...SENDS])).toEqual([]);
    // the retry asks again, and the host answers now
    const before = await count(page, "host_agent_def_list");
    await setFake(page, { agentDefsError: null as any, agentDefs: { agents: [] } });
    await btn(s, "Thử lại").click();
    await calledMore(page, "host_agent_def_list", before);
    await expect(btn(s, "Tạo định nghĩa")).toBeVisible();
  });
}

// =====================================================================================================================================================
// Which Role (Q26)

test("a Role reaches the host only by its own button: the three states", async ({ page }) => {
  await openRoles(page, { hostRoles: [sendable("po"), sendable("qa", { instruction: "Old text" })] });
  const s = section(page);
  await expect(s).toContainText("Khớp host");
  await pickRole(page, "QA / QC Engineer");
  await expect(editor(page, "QA / QC Engineer")).toBeVisible();
  await expect(s).toContainText("Khác host");
  await pickRole(page, "Live Tester");
  await expect(editor(page, "Live Tester")).toBeVisible();
  // not on the host: the sync line and the push only; no definition is offered, and none is sent
  await expect(s).toContainText("Chưa có trên host");
  await expect(btn(s, "Đưa lên host")).toBeVisible();
  for (const b of ["Tạo định nghĩa", "Lưu định nghĩa", "Cho Sẵn sàng"]) await expect(btn(s, b)).toHaveCount(0);
  await noSends(page);
});

test("a Role reaches the host only by its own button: absent when equal, disabled while the form is dirty, a click reads, asks with field names, then sends", async ({
  page,
}) => {
  const stale = sendable("qa", { instruction: "Old text" });
  await openRoles(page, { hostRoles: [sendable("po"), stale] });
  await expect(section(page)).toContainText("Khớp host");
  await expect(btn(section(page), "Đưa lên host")).toHaveCount(0);
  await pickRole(page, "QA / QC Engineer");
  const qa = editor(page, "QA / QC Engineer");
  const s = section(page);
  await expect(btn(s, "Đưa lên host")).toBeEnabled();
  // the Role form is dirty: disabled, and the reason is visible text
  await qa.getByLabel("Chỉ dẫn").fill("Unsaved");
  await expect(btn(s, "Đưa lên host")).toBeDisabled();
  await expect(s).toContainText("Lưu role trước");
  await btn(qa, "Hủy").click();
  await expect(btn(s, "Đưa lên host")).toBeEnabled();
  // the click reads the host's Roles again, and asks: the names of the fields that differ, never their text, and the heal sentence
  const reads = await count(page, "role_list");
  await btn(s, "Đưa lên host").click();
  await calledMore(page, "role_list", reads);
  const asked = await answer(page, false);
  expect(asked).toMatch(/Chỉ dẫn|instruction/i);
  expect(asked).not.toContain("Old text");
  expect(asked).not.toContain(role("qa").instruction.slice(0, 40));
  expect(asked).toContain(L.healed);
  expect(await named(page, SENDS)).toEqual([]);
  await btn(s, "Đưa lên host").click();
  await answer(page, true);
  await calledTimes(page, "role_save", 1);
  const sent = await lastArgs(page, "role_save");
  expect(Object.keys(sent)).toEqual(["role"]);
  expect(sent.role).toEqual(sendable("qa"));
  // the lists are read again: the Role now reads equal, and the button is gone
  await expect(s).toContainText("Khớp host");
  await expect(btn(s, "Đưa lên host")).toHaveCount(0);
});

test("a Role reaches the host only by its own button: a refusal is shown as text in the section, once", async ({ page }) => {
  await openRoles(page, { hostRoles: [sendable("po", { instruction: "Old text" })], roleFail: { role_save: "there are at most 64 roles" } });
  const reads = await count(page, "role_list");
  await btn(section(page), "Đưa lên host").click();
  await answer(page, true);
  await calledMore(page, "role_list", reads + 1);
  await expect(section(page).getByRole("alert")).toContainText("there are at most 64 roles");
  await expect(page.getByText("there are at most 64 roles")).toHaveCount(1);
  expect(await count(page, "role_save")).toBe(1);
});

test("a Role reaches the host only by its own button: saving the Role form sends nothing to the host", async ({ page }) => {
  await openRoles(page);
  const po = editor(page);
  await po.getByLabel("Chỉ dẫn").fill("A new text");
  await po.getByRole("button", { name: "Lưu role" }).click();
  await calledTimes(page, "framework_save", 1);
  await expect(section(page)).toContainText("Khác host");
  await noSends(page);
});

// =====================================================================================================================================================
// The groups and what is shown

test("groups follow the host: one flipped flag moves a field, and a path with no label is shown by its path in its flag's group", async ({ page }) => {
  const fields = FIELDS.map((f) => (f.name === "notes.memory" ? { ...f, bound: true } : f)).concat([
    { name: "ceiling.futureWord", bound: true },
    { name: "notes.futureNote", bound: false },
  ]);
  await openRoles(page, { agentDefs: { agents: [record("po")], fields } });
  const s = section(page);
  await expect(field(s, L.turns)).toBeVisible();
  // `notes.memory` is bound now: it is out in the group of the limits, and not in "Chưa dùng"
  await expect(field(s, L.memory)).toBeVisible();
  await expect(s.getByText("ceiling.futureWord")).toBeVisible();
  const unused = await openUnused(s);
  await expect(unused.getByText(L.sentence)).toBeVisible();
  await expect(field(unused, L.prompt)).toBeVisible();
  await expect(field(unused, L.memory)).toHaveCount(0);
  await expect(unused.getByText("notes.futureNote")).toBeVisible();
  await expect(unused.getByText("ceiling.futureWord")).toHaveCount(0);
});

test("the unused group opens collapsed, every time the section opens, even when a field holds a value", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po", { notes: { memory: "a value" } })] } });
  const s = section(page);
  const trigger = s.getByRole("button", { name: /^Chưa dùng/ });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  // by keyboard: the owner's action
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  // a Role chosen: collapsed again
  await pickRole(page, "QA / QC Engineer");
  await expect(editor(page, "QA / QC Engineer")).toBeVisible();
  await pickRole(page, "Product Owner");
  await expect(editor(page)).toBeVisible();
  await expect(s.getByRole("button", { name: /^Chưa dùng/ })).toHaveAttribute("aria-expanded", "false");
  // a save: the section reads again and is collapsed
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("another value");
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await expect(s.getByRole("button", { name: /^Chưa dùng/ })).toHaveAttribute("aria-expanded", "false");
});

test("the unused group names no limit but in its one sentence", async ({ page }) => {
  const notes = { systemPrompt: "p", rules: [{ scope: "iketerm", name: "r1" }], memory: "m", delegation: "d", outputContract: "o", evaluation: "e" };
  await openRoles(page, { agentDefs: { agents: [available("po", { notes })] } });
  const s = section(page);
  const unused = await openUnused(s);
  const text = (await strings(unused)).replace(L.sentence, "");
  expect(await strings(unused)).toContain(L.sentence);
  expect(text).not.toMatch(/giới hạn|chặn|cấm/i);
  // the summary holds none of the three words either
  expect(await strings(summary(page))).not.toMatch(/giới hạn|chặn|cấm/i);
});

test("the summary lists the bound fields as the host holds them and never a stored-only field", async ({ page }) => {
  const notes = {
    systemPrompt: "CANARY-SYS",
    rules: [{ scope: "iketerm", name: "CANARY-RULE" }],
    memory: "CANARY-MEM",
    delegation: "CANARY-DEL",
    outputContract: "CANARY-OUT",
    evaluation: "CANARY-EVAL",
  };
  await openRoles(page, { agentDefs: { agents: [available("po", { notes })] } });
  const text = await summary(page).innerText();
  for (const w of ["claude", "headless", "plan", "Read", "Bash(rm:*)", "sonnet"]) expect(text).toContain(w);
  expect(text).toMatch(/\b20\b/);
  expect(text).toMatch(/1[.,]5/);
  expect(text).toMatch(/\b600\b/);
  expect(text).not.toContain("CANARY");
  for (const l of [L.prompt, L.memory, L.delegation, L.output, L.evaluation, "Quy tắc kèm theo"]) expect(text).not.toContain(l);
});

test("the summary shows what the host answered, not what was typed", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po", { limits: { ...LIMITS, ceiling: { ...LIMITS.ceiling, allow: ["Read"] } } })] } });
  const s = section(page);
  await field(s, L.allow).fill("Write\nRead\nRead");
  // a value typed and not saved changes nothing in the summary
  await expect(s.getByRole("status")).toBeVisible();
  expect(await summary(page).innerText()).not.toContain("Write");
  await btn(s, "Lưu định nghĩa").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_save", 1);
  // the request: exactly the four keys, the version last answered, the whole form
  const sent = (await lastArgs(page, "host_agent_def_save")).args;
  expect(Object.keys(sent).sort()).toEqual(["limits", "notes", "role", "version"]);
  expect(sent.role).toBe("po");
  expect(sent.version).toBe(4);
  // the host sorted and de-duplicated, and paused the agent: the screen shows that answer
  await expect(btn(s, "Cho Sẵn sàng")).toBeVisible();
  await expect(btn(s, "Tạm dừng")).toHaveCount(0);
  const text = await summary(page).innerText();
  expect(text).toMatch(/Read[\s\S]*Write/);
  expect(text.match(/Read/g)).toHaveLength(1);
  expect(await field(s, L.allow).inputValue()).toBe("Read\nWrite");
});

test("empty means nothing in the words of the screen", async ({ page }) => {
  const limits = { runtime: "claude", ceiling: { modes: [], permissionModes: [], allow: [] }, budget: {} };
  await openRoles(page, { agentDefs: { agents: [record("po", { limits })] } });
  const text = await summary(page).innerText();
  expect(text.match(/không cho phép gì/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  expect(text.match(/không đặt trần/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  expect(text).toContain("mỗi lần chạy");
  expect(text).toMatch(/Grant/);
  // the screen's own words never say "no limit" or imply a folder (a tool word the owner typed is shown as typed and not judged)
  const words = [text, ...(await section(page).locator("label").allInnerTexts())].join("\n");
  expect(words).not.toMatch(/không giới hạn/i);
  expect(words).not.toMatch(/thư mục|repo|ngoài/i);
});

test("the state, version and time of the host's answer are shown, and an unknown state word offers no move", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po"), record("qa", { state: "no-such-state" })] } });
  const s = section(page);
  await expect(s).toContainText("Sẵn sàng");
  await expect(s).toContainText(/\b4\b/);
  await expect(s).toContainText(/\b0?8:30\b/);
  await pickRole(page, "QA / QC Engineer");
  await expect(editor(page, "QA / QC Engineer")).toBeVisible();
  await expect(s).toContainText("không đọc được");
  for (const b of ["Cho Sẵn sàng", "Tạm dừng", "Chấm dứt"]) await expect(btn(s, b)).toHaveCount(0);
});

// =====================================================================================================================================================
// Editing and saving

test("a refused save shows the host's words and keeps the form", async ({ page }) => {
  const message = "ceiling.allow: <b>bad</b> word";
  await openRoles(page, { agentDefs: { agents: [record("po")] }, agentDefsFail: { host_agent_def_save: { code: "invalid_args", message } } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("what the owner typed");
  await clickThenReread(page, btn(s, "Lưu định nghĩa"));
  await calledTimes(page, "host_agent_def_save", 1);
  const alert = s.getByRole("alert");
  await expect(alert).toContainText(message);
  // text, not markup
  await expect(alert.locator("b")).toHaveCount(0);
  await expect(field(s, L.memory)).toHaveValue("what the owner typed");
  const sent = (await lastArgs(page, "host_agent_def_save")).args;
  expect(Object.keys(sent).sort()).toEqual(["limits", "notes", "role", "version"]);
  expect(sent.limits).toEqual(filled(LIMITS));
  expect(sent.notes.memory).toBe("what the owner typed");
  expect(await count(page, "host_agent_def_save")).toBe(1);
});

test("a stale save re-reads and never retries: the re-read record equals what was sent, so no error", async ({ page }) => {
  await openRoles(page, {
    agentDefs: { agents: [record("po")] },
    agentDefsFail: { host_agent_def_save: { code: "exists", message: "định nghĩa đã đổi; hãy xem lại" } },
  });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("same text");
  // another window saved the very same text meanwhile
  await patchAgent(page, "po", { notes: { memory: "same text" }, version: 5 });
  const reads = await count(page, "host_agent_def_list");
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await calledMore(page, "host_agent_def_list", reads);
  await expect(s.getByRole("alert")).toHaveCount(0);
  expect(await count(page, "host_agent_def_save")).toBe(1);
});

test("a stale save re-reads and never retries: another record shows the host's message once and keeps what was typed", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("what the owner typed");
  // another window changed the limits: the owner's version is stale
  await patchAgent(page, "po", NARROWED);
  const reads = await count(page, "host_agent_def_list");
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await calledMore(page, "host_agent_def_list", reads);
  await expect(s.getByRole("alert").filter({ hasText: "định nghĩa đã đổi; hãy xem lại" })).toHaveCount(1);
  await expect(field(await openUnusedIfClosed(s), L.memory)).toHaveValue("what the owner typed");
  expect(await count(page, "host_agent_def_save")).toBe(1);
});
async function openUnusedIfClosed(s: Locator) {
  const trigger = s.getByRole("button", { name: /^Chưa dùng/ });
  return (await trigger.getAttribute("aria-expanded")) === "true" ? s.locator(`[id="${await trigger.getAttribute("aria-controls")}"]`) : openUnused(s);
}

test("an unsaved definition asks before the owner leaves", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po", { notes: { memory: "saved" } })] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("unsaved");
  // another Role: asked first; Hủy stays
  await pickRole(page, "Live Tester");
  await answer(page, false);
  await expect(editor(page)).toBeVisible();
  await expect(field(s, L.memory)).toHaveValue("unsaved");
  // another tab of Settings: asked first too
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  await answer(page, false);
  await expect(field(s, L.memory)).toHaveValue("unsaved");
  // Hủy of the definition puts back the last answer, and then nothing is asked
  await btn(s, "Hủy sửa định nghĩa").click();
  await expect(field(s, L.memory)).toHaveValue("saved");
  await pickRole(page, "Live Tester");
  await expect(editor(page, "Live Tester")).toBeVisible();
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
});

test("the definition is edited and made available by keyboard only", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  // every control has a name, no tabindex is positive, and the reading order is the one of 22.4
  const facts = await s.evaluate(
    (root, words) => {
      const name = (el: Element) =>
        el.getAttribute("aria-label") ||
        el.getAttribute("aria-labelledby") ||
        (el as HTMLInputElement).labels?.[0]?.textContent ||
        el.textContent?.trim() ||
        el.getAttribute("title") ||
        "";
      // the design system's checkbox keeps a hidden `aria-hidden` input beside its button: it is not a control a reader meets
      const controls = [...root.querySelectorAll("input,textarea,select,button,[role=checkbox],[role=switch]")].filter(
        (c) => c.getAttribute("aria-hidden") !== "true",
      );
      return {
        nameless: controls.filter((c) => !name(c)).map((c) => c.outerHTML.slice(0, 200)),
        positive: controls.filter((c) => Number(c.getAttribute("tabindex")) > 0).length,
        order: words.map((w) => controls.findIndex((c) => name(c).trim().startsWith(w))),
      };
    },
    ["Cho Sẵn sàng", L.runtime, L.turns, "Chưa dùng", "Lưu định nghĩa", "Hủy sửa định nghĩa"],
  );
  expect(facts.nameless).toEqual([]);
  expect(facts.positive).toBe(0);
  expect(facts.order.every((i) => i >= 0)).toBe(true);
  expect(facts.order).toEqual([...facts.order].sort((a, b) => a - b));
  // reach a field, type, open "Chưa dùng" and save: keys only (a change of a Đã cấu hình agent has no notice)
  await field(s, L.turns).focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("10");
  await s.getByRole("button", { name: /^Chưa dùng/ }).focus();
  await page.keyboard.press("Enter");
  await expect(s.getByRole("button", { name: /^Chưa dùng/ })).toHaveAttribute("aria-expanded", "true");
  await btn(s, "Lưu định nghĩa").focus();
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_agent_def_save", 1);
  expect((await lastArgs(page, "host_agent_def_save")).args.limits.budget.maxTurns).toBe(10);
  // the move: the confirmation focuses Hủy first, Tab reaches OK, Enter confirms
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await btn(s, "Cho Sẵn sàng").focus();
  await page.keyboard.press("Enter");
  const dialog = page.locator("[data-confirm]");
  await expect(dialog.getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_agent_def_move", 1);
  expect((await lastArgs(page, "host_agent_def_move")).args).toEqual({ role: "po", version: 5, to: "available" });
  // the end: asked first, and keys do it
  await expect(btn(s, "Chấm dứt")).toBeEnabled();
  await btn(s, "Chấm dứt").focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await calledTimes(page, "host_agent_def_move", 2);
  expect((await lastArgs(page, "host_agent_def_move")).args.to).toBe("terminated");
});

// =====================================================================================================================================================
// The notice before a change

test("a change of a limit says what it puts back before it is saved", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  // a narrowing counts too (Q3): the notice is beside the field as soon as it is touched, and names no rule and no count
  await field(s, L.turns).fill("10");
  const notice = s.getByRole("status");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Tạm dừng");
  await expect(notice).toContainText("mất duyệt");
  expect(await notice.innerText()).not.toMatch(/\d+\s*(quy tắc|rule)/i);
  // the Save button sends nothing until the owner confirms; Hủy sends nothing
  await btn(s, "Lưu định nghĩa").click();
  const text = await answer(page, false);
  expect(text).toContain("Tạm dừng");
  expect(text).toContain("mất duyệt");
  await noSends(page);
  await btn(s, "Lưu định nghĩa").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_save", 1);
  expect((await lastArgs(page, "host_agent_def_save")).args.limits.budget.maxTurns).toBe(10);
  await expect(btn(s, "Cho Sẵn sàng")).toBeVisible();
});

test("a change that gives no notice saves with no confirmation, and a notes-only save sends the limits as the host answered", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("a note");
  await expect(s.getByRole("status")).toHaveCount(0);
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  const sent = (await lastArgs(page, "host_agent_def_save")).args;
  expect(Object.keys(sent).sort()).toEqual(["limits", "notes", "role", "version"]);
  expect(sent.limits).toEqual(filled(LIMITS));
  expect(sent.notes.memory).toBe("a note");
  // the agent is not paused by a screen that re-typed a value
  await expect(btn(s, "Tạm dừng")).toBeVisible();
});

test("a change of a Nháp definition gives no notice and saves directly", async ({ page }) => {
  await openRoles(page, { hostRoles: [sendable("po", { instruction: "" })], agentDefs: { agents: [record("po", { limits: { runtime: "claude" } })] } });
  const s = section(page);
  await field(s, L.turns).fill("10");
  await expect(s.getByRole("status")).toHaveCount(0);
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
});

// =====================================================================================================================================================
// The moves of availability

test("Sẵn sàng is the owner's click and shows the limits first", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  // nothing is sent by opening the screen, by a timer or by a default
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await noSends(page);
  await btn(s, "Cho Sẵn sàng").click();
  const reads = await count(page, "role_list");
  const text = await answer(page, false);
  // the confirmation shows the host's values, and for a first move the rules that ask again
  expect(text).toContain("sonnet");
  expect(text).toContain("Read");
  expect(text).toContain("mất duyệt");
  await noSends(page);
  expect(reads).toBeGreaterThan(0);
  await btn(s, "Cho Sẵn sàng").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_move", 1);
  expect((await lastArgs(page, "host_agent_def_move")).args).toEqual({ role: "po", version: 4, to: "available" });
  await expect(btn(s, "Tạm dừng")).toBeVisible();
  expect(await count(page, "host_agent_def_move")).toBe(1);
});

test("Sẵn sàng is the owner's click: from Tạm dừng the rules are not mentioned, and the host's refusal is shown as it says", async ({ page }) => {
  const message = "chỉ chuyển sang Sẵn sàng khi Role có chỉ dẫn, có runtime của host";
  await openRoles(page, { agentDefs: { agents: [paused("po")] }, agentDefsFail: { host_agent_def_move: { code: "invalid_args", message } } });
  const s = section(page);
  const reads = await count(page, "host_agent_def_list");
  await btn(s, "Cho Sẵn sàng").click();
  expect(await answer(page, true)).not.toContain("mất duyệt");
  await calledMore(page, "host_agent_def_list", reads);
  await calledTimes(page, "host_agent_def_move", 1);
  await expect(s.getByRole("alert")).toContainText(message);
  expect(await count(page, "host_agent_def_move")).toBe(1);
});

test("Sẵn sàng is the owner's click: it is disabled, with its reason as text, while the Role is not the host's", async ({ page }) => {
  await openRoles(page, { hostRoles: [sendable("po", { instruction: "Old text" })], agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await expect(s).toContainText("Khác host");
  await expect(btn(s, "Cho Sẵn sàng")).toBeDisabled();
  await noSends(page);
});

test("Sẵn sàng is the owner's click: it is disabled, with its reason as text, while the definition form or the Role form is dirty", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await expect(s).toContainText("Khớp host");
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await field(s, L.turns).fill("10");
  await expect(btn(s, "Cho Sẵn sàng")).toBeDisabled();
  await expect(s).toContainText("Lưu định nghĩa trước");
  await btn(s, "Hủy sửa định nghĩa").click();
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await editor(page).getByLabel("Chỉ dẫn").fill("Unsaved");
  await expect(btn(s, "Cho Sẵn sàng")).toBeDisabled();
  await expect(s).toContainText("Lưu role trước");
  await noSends(page);
});

test("Sẵn sàng is the owner's click: at the click the Roles are read again and the move stops when the Role no longer reads Khớp host", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await setFake(page, { hostRoles: [sendable("po", { instruction: "Changed on the host" })] });
  const reads = await count(page, "role_list");
  await btn(s, "Cho Sẵn sàng").click();
  await calledMore(page, "role_list", reads);
  await expect(s).toContainText("Khác host");
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  await noSends(page);
});

test("Sẵn sàng is the owner's click: while the write is in flight no move is offered and nothing is sent twice", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] }, agentDefsWriteDelayMs: 1500 });
  const s = section(page);
  const reads = await count(page, "host_agent_def_list");
  await btn(s, "Cho Sẵn sàng").click();
  await answer(page, true);
  await expect(btn(s, "Cho Sẵn sàng")).toBeDisabled();
  await expect(btn(s, "Chấm dứt")).toBeDisabled();
  await expect(btn(s, "Tạm dừng")).toBeVisible({ timeout: 10_000 });
  await calledMore(page, "host_agent_def_list", reads);
  expect(await count(page, "host_agent_def_move")).toBe(1);
});

test("pause is direct and end asks first", async ({ page }) => {
  // the Role reads Khác host and the form is dirty: the brake and the end are not disabled by either
  await openRoles(page, { hostRoles: [sendable("po", { instruction: "Old text" })], agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("dirty");
  await expect(btn(s, "Tạm dừng")).toBeEnabled();
  await expect(btn(s, "Chấm dứt")).toBeEnabled();
  await btn(s, "Hủy sửa định nghĩa").click();
  await btn(s, "Tạm dừng").click();
  await calledTimes(page, "host_agent_def_move", 1);
  expect((await lastArgs(page, "host_agent_def_move")).args).toEqual({ role: "po", version: 4, to: "paused" });
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  // the end: permanent, said first; Hủy sends nothing
  await btn(s, "Chấm dứt").click();
  expect(await answer(page, false)).toMatch(/vĩnh viễn/);
  expect(await count(page, "host_agent_def_move")).toBe(1);
  await btn(s, "Chấm dứt").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_move", 2);
  expect((await lastArgs(page, "host_agent_def_move")).args.to).toBe("terminated");
});

test("pause is direct and end asks first: the host's refusal to end a Role with a run going is shown as it says", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] }, agentDefsBusy: ["po"] });
  await btn(section(page), "Chấm dứt").click();
  await answer(page, true);
  await expect(section(page).getByRole("alert")).toContainText("hãy dừng lần chạy trước");
});

test("pause is direct and end asks first: Chấm dứt is offered from every state but Chấm dứt", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po"), paused("qa"), record("tester", { limits: { runtime: "claude" } })] } });
  for (const name of ["Product Owner", "QA / QC Engineer", "Live Tester"]) {
    await pickRole(page, name);
    await expect(editor(page, name)).toBeVisible();
    await expect(btn(section(page), "Chấm dứt")).toBeVisible();
  }
});

// =====================================================================================================================================================
// A Chấm dứt agent, an unreadable record, a record whose Role the Desktop does not list

test("an ended or unreadable definition offers nothing but what the host allows: Chấm dứt", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po", { state: "terminated", limits: LIMITS })], unreadable: [{ role: "qa", version: 7 }] } });
  const s = section(page);
  // an ended agent: every field disabled, no Save, no move, and it says so
  await expect(s).toContainText(/vĩnh viễn/);
  for (const b of ["Lưu định nghĩa", "Cho Sẵn sàng", "Tạm dừng", "Chấm dứt"]) await expect(btn(s, b)).toHaveCount(0);
  const trigger = s.getByRole("button", { name: /^Chưa dùng/ });
  if (await trigger.count()) await trigger.click();
  expect(await s.evaluate((root) => [...root.querySelectorAll("input,textarea")].filter((e) => !(e as HTMLInputElement).disabled).length)).toBe(0);
  // an unreadable record: its Role and version, that it cannot be read, and Chấm dứt only, built from the Role and the version alone
  await pickRole(page, "QA / QC Engineer");
  await expect(editor(page, "QA / QC Engineer")).toBeVisible();
  await expect(s).toContainText("không đọc được");
  for (const b of ["Lưu định nghĩa", "Cho Sẵn sàng", "Tạm dừng"]) await expect(btn(s, b)).toHaveCount(0);
  await btn(s, "Chấm dứt").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_move", 1);
  expect((await lastArgs(page, "host_agent_def_move")).args).toEqual({ role: "qa", version: 7, to: "terminated" });
});

test("an ended or unreadable definition offers nothing but what the host allows: a record of a Role the Desktop does not list is a row that never offers Sẵn sàng", async ({
  page,
}) => {
  await openRoles(page, { agentDefs: { agents: [available("ghost-a"), paused("ghost-b")] } });
  const rowOf = (id: string) => page.getByText(L.rowOnly).locator("xpath=ancestor::*[.//button[normalize-space()='Chấm dứt']][1]").filter({ hasText: id });
  const a = rowOf("ghost-a");
  const b = rowOf("ghost-b");
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  for (const row of [a, b]) {
    await expect(btn(row, "Cho Sẵn sàng")).toHaveCount(0);
    await expect(btn(row, "Chấm dứt")).toBeVisible();
  }
  // Sẵn sàng has the brake on screen; Tạm dừng has none to offer
  await expect(btn(b, "Tạm dừng")).toHaveCount(0);
  await btn(a, "Tạm dừng").click();
  await calledTimes(page, "host_agent_def_move", 1);
  expect((await lastArgs(page, "host_agent_def_move")).args).toEqual({ role: "ghost-a", version: 4, to: "paused" });
  await btn(b, "Chấm dứt").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_move", 2);
  expect((await lastArgs(page, "host_agent_def_move")).args.to).toBe("terminated");
});

// =====================================================================================================================================================
// Drafts

const MINE = { id: "mine", name: "Mine", summary: "", instruction: "Do the work.", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] };
const withMine = { version: 1, roles: [...SEED_ROLES, MINE], workflows: SEED_WORKFLOWS, bindings: [] };

test("a shipped Role is offered as a draft and nothing is created without a click", async ({ page }) => {
  const mine = shape(MINE);
  await openRoles(page, { framework: JSON.stringify(withMine), hostRoles: [sendable("po"), mine] });
  const s = section(page);
  await expect(btn(s, "Tạo định nghĩa")).toBeVisible();
  await noSends(page);
  await btn(s, "Tạo định nghĩa").click();
  // the form: the runtime filled in, every other field empty, nothing sent yet
  await expect(field(s, L.runtime)).toHaveValue("claude");
  for (const l of [L.model, L.allow, L.permission, L.turns, L.cost, L.seconds]) await expect(field(s, l)).toHaveValue("");
  for (const m of Object.values(L.mode)) await expect(s.getByRole("checkbox", { name: m })).not.toBeChecked();
  await noSends(page);
  // the first save: the Role then runs nowhere until Sẵn sàng, said first; Hủy sends nothing
  await btn(s, "Lưu định nghĩa").click();
  expect(await answer(page, false)).toContain("Sẵn sàng");
  await noSends(page);
  await btn(s, "Lưu định nghĩa").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_save", 1);
  const sent = (await lastArgs(page, "host_agent_def_save")).args;
  expect(sent).toMatchObject({ role: "po", version: 0 });
  expect(sent.limits).toEqual(filled({ runtime: "claude" }));
  // never Sẵn sàng, and the offer is not repeated once a record exists
  await expect(btn(s, "Tạo định nghĩa")).toHaveCount(0);
  await expect(btn(s, "Cho Sẵn sàng")).toHaveCount(0);
  expect(await count(page, "host_agent_def_move")).toBe(0);
  // the owner's own Role is offered the same
  await pickRole(page, "Mine");
  await expect(editor(page, "Mine")).toBeVisible();
  await expect(btn(s, "Tạo định nghĩa")).toBeVisible();
});

// =====================================================================================================================================================
// Text and secrets

test("every text box says not to paste a secret", async ({ page }) => {
  const notes = { systemPrompt: "p", rules: [{ scope: "iketerm", name: "r1" }], memory: "m", delegation: "d", outputContract: "o", evaluation: "e" };
  await openRoles(page, { agentDefs: { agents: [record("po", { notes })] } });
  const s = section(page);
  await openUnused(s);
  const po = editor(page);
  const facts = await po.evaluate((root, hint) => {
    const controls = [...root.querySelectorAll("textarea, input")].filter(
      (c) => !["checkbox", "radio", "button", "hidden"].includes((c as HTMLInputElement).type),
    );
    const described = controls.filter((c) => {
      const id = c.getAttribute("aria-describedby");
      return !!id && id.split(" ").some((i) => document.getElementById(i)?.textContent?.trim() === hint);
    });
    const hints = [...root.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent?.trim() === hint);
    return { controls: controls.length, described: described.length, hints: hints.length, passwords: root.querySelectorAll("input[type=password]").length };
  }, L.hint);
  expect(facts.controls).toBeGreaterThan(10);
  expect(facts.described).toBe(facts.controls);
  expect(facts.hints).toBe(facts.controls);
  expect(facts.passwords).toBe(0);
  // no control for a token, an environment value, a folder or a gate
  const labels = (await s.locator("label").allInnerTexts()).join("\n");
  expect(labels).not.toMatch(/token|env|thư mục|gate/i);
});

test("role text renders as text", async ({ page }) => {
  const evil = ['<img src=x onerror="window.__pwn=1">', "<script>window.__pwn=1</script>", "[click](http://x.test)", "{{x}}"];
  const ROLE = { ...MINE, name: 'Evil <img src=x onerror="window.__pwn=1">', summary: "[a](http://x.test) {{x}}", instruction: evil.join("\n") };
  const fw = { ...withMine, roles: [...SEED_ROLES, ROLE] };
  const limits = {
    runtime: "claude",
    ceiling: { modes: ["headless"], model: "<b>m</b>", permissionModes: ["plan"], allow: evil, deny: [] },
    budget: { maxSeconds: 60 },
  };
  const hostRole = shape(ROLE);
  await openRoles(page, { framework: JSON.stringify(fw), hostRoles: [hostRole], agentDefs: { agents: [record("mine", { limits })] } });
  const list = page.getByRole("list", { name: "Danh sách" });
  await list.getByRole("button", { name: /^Evil/ }).click();
  const s = section(page);
  for (const w of ["[click](http://x.test)", "<script>window.__pwn=1</script>", "{{x}}", "<b>m</b>"]) await expect(summary(page)).toContainText(w);
  await expect(s.locator("img, script, a[href], b")).toHaveCount(0);
  await expect(list.locator("img, script, a, b")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__pwn)).toBeUndefined();
});

test("a Role holding a key is not pushed", async ({ page }) => {
  const secret = "https://me:hunter2@example.com/repo.git";
  const fw = { ...withMine, roles: SEED_ROLES.map((r) => (r.id === "po" ? { ...r, instruction: `Clone ${secret} first.` } : r)) };
  await openRoles(page, { framework: JSON.stringify(fw), hostRoles: [sendable("po", { instruction: "Old text" })] });
  const s = section(page);
  await btn(s, "Đưa lên host").click();
  // the field's name, never its text, in the section's alert only; nothing is sent
  const alert = s.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/Chỉ dẫn|instruction/i);
  expect(await alert.innerText()).not.toContain("hunter2");
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  expect(await count(page, "role_save")).toBe(0);
});

// =====================================================================================================================================================
// A definition changed elsewhere

test("a definition changed elsewhere is shown before a save: a narrowing made elsewhere, found through exists", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("typed");
  // another window narrowed the turns and raised the version
  await patchAgent(page, "po", NARROWED);
  await clickThenReread(page, btn(s, "Lưu định nghĩa"));
  await calledTimes(page, "host_agent_def_save", 1);
  // the typed values stay; the line names the field and not the value; Save sends nothing
  const line = s.getByText(L.elsewhere);
  await expect(line).toBeVisible();
  const lineText = await line.innerText();
  expect(lineText).toContain(L.turns);
  expect(lineText).not.toMatch(/\b5\b/);
  await expect(field(await openUnusedIfClosed(s), L.memory)).toHaveValue("typed");
  await expect(btn(s, "Lưu định nghĩa")).toBeDisabled();
  // "Giữ bản của tôi": Save is back, and the notice is computed against the host's record: the form's 20 turns widen the 5
  await btn(s, "Giữ bản của tôi").click();
  await expect(btn(s, "Lưu định nghĩa")).toBeEnabled();
  await expect(s.getByRole("status")).toContainText("Tạm dừng");
  expect(await count(page, "host_agent_def_save")).toBe(1);
});

test("a definition changed elsewhere is shown before a save: Dùng bản trên host makes the form the host's record", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("typed");
  await patchAgent(page, "po", { ...NARROWED, notes: { memory: "from the host" } });
  await clickThenReread(page, btn(s, "Lưu định nghĩa"));
  await expect(s.getByText(L.elsewhere)).toBeVisible();
  await btn(s, "Dùng bản trên host").click();
  await expect(field(s, L.turns)).toHaveValue("5");
  await expect(field(await openUnusedIfClosed(s), L.memory)).toHaveValue("from the host");
  await expect(s.getByText(L.elsewhere)).toHaveCount(0);
  expect(await count(page, "host_agent_def_save")).toBe(1);
});

test("a definition changed elsewhere is shown before a save: a read that changes only the version or the state keeps the typed values with no such message", async ({
  page,
}) => {
  await openRoles(page, { agentDefs: { agents: [available("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("typed");
  // the owner's own pause elsewhere: the state and the version move, the content does not
  await patchAgent(page, "po", { state: "paused", version: 5 });
  await clickThenReread(page, btn(s, "Lưu định nghĩa"));
  await calledTimes(page, "host_agent_def_save", 1);
  await expect(s.getByText(L.elsewhere)).toHaveCount(0);
  await expect(field(await openUnusedIfClosed(s), L.memory)).toHaveValue("typed");
  // the next save carries the new version
  await expect(btn(s, "Lưu định nghĩa")).toBeEnabled();
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 2);
  expect((await lastArgs(page, "host_agent_def_save")).args.version).toBe(5);
});

// =====================================================================================================================================================
// To which host (22.8)

test("the five commands carry no hostId and run only after the list answered", async ({ page }) => {
  await openRoles(page, { hostRoles: [sendable("po", { instruction: "Old text" })], agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await btn(s, "Đưa lên host").click();
  await answer(page, true);
  await calledTimes(page, "role_save", 1);
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await btn(s, "Cho Sẵn sàng").click();
  await answer(page, true);
  await calledTimes(page, "host_agent_def_move", 1);
  const all: { cmd: string; args: any }[] = await page.evaluate(() => (window as any).__fake.calls.filter((c: any) => /^(host_agent_def_|role_)/.test(c.cmd)));
  expect(all.length).toBeGreaterThan(3);
  for (const c of all) expect(JSON.stringify(c.args), c.cmd).not.toContain("hostId");
  const first = (prefix: string) => all.findIndex((c) => c.cmd.startsWith(prefix));
  expect(first("host_agent_def_list")).toBe(0);
  expect(first("role_")).toBeGreaterThan(first("host_agent_def_list"));
});

// =====================================================================================================================================================
// The debts

const MON = {
  id: "hm-1",
  name: "Bugs",
  repo: "/r/app",
  on: true,
  everySec: 300,
  kind: "custom",
  tool: "shell",
  params: { command: "./list.sh" },
  requests: [],
  workflow: "wf-fix",
  prompt: "",
  rule: { perHour: 2 },
  ruleOn: false,
  lastError: null,
};

/** The Monitor panel of the Claude tab, with the host monitors seeded. */
async function openMonitors(page: Page, monitors: Record<string, unknown>[], fake: Fake = {}) {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "s1", name: null } }, hostMonitors: { local: monitors }, ...fake } as Fake);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("button", { name: "Monitor", exact: true }).click();
  return page.getByRole("complementary", { name: "Monitor" });
}

test("a monitor rule is approved with the hash it showed", async ({ page }) => {
  const panel = await openMonitors(page, [
    { ...MON, approvalHash: "ah-1" },
    { ...MON, id: "hm-2", name: "Old host" },
  ]);
  const row = panel.getByTestId("host-monitor-hm-1");
  await expect(row).toContainText("Quy tắc chờ duyệt");
  // the list is not read again before the click: what the row showed is what is sent, even if the host's hash moved since
  await page.evaluate(() => Object.assign((window as any).__fake.state.hostMonitors.local[0], { approvalHash: "ah-2" }));
  await row.getByRole("button", { name: "Duyệt quy tắc" }).click();
  await calledTimes(page, "host_monitor_rule_approve", 1);
  expect((await lastArgs(page, "host_monitor_rule_approve")).approvalHash).toBe("ah-1");
  expect(await lastArgs(page, "host_monitor_rule_approve")).toEqual({ id: "hm-1", approvalHash: "ah-1" });
  // a row without a hash (an older host) is approved by id, as today
  await panel.getByTestId("host-monitor-hm-2").getByRole("button", { name: "Duyệt quy tắc" }).click();
  await calledTimes(page, "host_monitor_rule_approve", 2);
  expect(await lastArgs(page, "host_monitor_rule_approve")).toEqual({ id: "hm-2" });
});

test("a changed rule is not approved and is shown again", async ({ page }) => {
  const stale = "quy tắc đã đổi; hãy xem lại";
  const panel = await openMonitors(page, [{ ...MON, approvalHash: "ah-1" }], { monitorApproveRefusal: stale });
  const row = panel.getByTestId("host-monitor-hm-1");
  const reads = await count(page, "host_monitor_list");
  await row.getByRole("button", { name: "Duyệt quy tắc" }).click();
  await calledTimes(page, "host_monitor_rule_approve", 1);
  // the host's text is shown, the monitors are read again, and nothing is approved again by itself
  await expect(page.getByText(stale)).toBeVisible();
  await calledMore(page, "host_monitor_list", reads);
  await expect(row).toContainText("Quy tắc chờ duyệt");
  expect(await count(page, "host_monitor_rule_approve")).toBe(1);
});

// =====================================================================================================================================================
// The fix round of F2

test("a failed re-read after a save keeps the typed form and says so in the alert, with no error screen", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("typed and saved");
  // the host takes the save and then cannot be read: the next read of the list fails once
  await setFake(page, { agentDefsFail: { host_agent_def_list: { code: "internal", message: "the host stopped answering" } } });
  await btn(s, "Lưu định nghĩa").click();
  await calledTimes(page, "host_agent_def_save", 1);
  await expect(s.getByRole("alert")).toContainText("the host stopped answering");
  // the screen stays: the form is there with what the owner typed, and it is not replaced by the line of a failed first read
  await expect(field(await openUnusedIfClosed(s), L.memory)).toHaveValue("typed and saved");
  await expect(field(s, L.turns)).toBeVisible();
  await expect(btn(s, "Thử lại")).toHaveCount(0);
  await expect(s.getByRole("status").filter({ hasText: /Đang tải|Đang đọc/ })).toHaveCount(0);
  // nothing was sent again by itself
  expect(await count(page, "host_agent_def_save")).toBe(1);
  expect(await count(page, "host_agent_def_move")).toBe(0);
});

test("Nhân đôi asks before it drops a dirty definition, and Hủy keeps both the form and the Role", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po", { notes: { memory: "saved" } })] } });
  const s = section(page);
  const unused = await openUnused(s);
  await field(unused, L.memory).fill("unsaved");
  await btn(editor(page), "Nhân đôi").click();
  await answer(page, false);
  expect(await count(page, "framework_save")).toBe(0);
  await expect(editor(page)).toBeVisible();
  await expect(field(s, L.memory)).toHaveValue("unsaved");
  // confirmed: the copy is made and opens, and the unsaved definition is dropped with the editor
  await btn(editor(page), "Nhân đôi").click();
  await answer(page, true);
  await calledTimes(page, "framework_save", 1);
  const saved = JSON.parse((await lastArgs(page, "framework_save")).json);
  expect(saved.roles.filter((r: any) => r.name.startsWith("Product Owner"))).toHaveLength(2);
  await noSends(page);
});

test("Nhân đôi with a clean definition asks nothing", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  await btn(editor(page), "Nhân đôi").click();
  await calledTimes(page, "framework_save", 1);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
});

test("no button of the definition section submits the Settings form", async ({ page }) => {
  const notes = { rules: [{ scope: "iketerm", name: "r1" }] };
  // QA reads "Khác host" from the start, so its push button is on screen
  await openRoles(page, { hostRoles: [sendable("po"), sendable("qa", { instruction: "Old text" })], agentDefs: { agents: [paused("po", { notes })] } });
  // the Settings form is dirty, so a button that submitted it would call save_config
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  await page.locator("#set-max").fill("7");
  // the run-limit row of the sandbox card has a "Lưu" of its own: the save bar's one is the form's submit
  await expect(page.getByRole("button", { name: "Lưu", exact: true }).and(page.locator("[type=submit]"))).toBeEnabled();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  const s = section(page);
  await expect(field(s, L.turns)).toBeVisible();
  // every button there is a plain button, whichever state the section shows
  const types = () =>
    s.evaluate((root) =>
      [...root.querySelectorAll("button")].filter((b) => b.type !== "button").map((b) => b.textContent?.trim() || b.getAttribute("aria-label")),
    );
  expect(await types()).toEqual([]);
  const unused = await openUnused(s);
  await expect(unused.getByRole("button").first()).toBeVisible();
  expect(await types()).toEqual([]);
  // and pressing them submits nothing: the collapsible, the form's own Hủy once dirty, the brake's neighbours
  await field(unused, L.memory).fill("dirty");
  await btn(s, "Hủy sửa định nghĩa").click();
  await btn(s, "Cho Sẵn sàng").click();
  await answer(page, false);
  await btn(s, "Chấm dứt").click();
  await answer(page, false);
  expect(await count(page, "save_config")).toBe(0);
  // a section state with other buttons: a Role that differs from the host's (the push)
  await pickRole(page, "QA / QC Engineer");
  await expect(editor(page, "QA / QC Engineer")).toBeVisible();
  await expect(btn(s, "Đưa lên host")).toBeVisible();
  expect(await types()).toEqual([]);
  await btn(s, "Đưa lên host").click();
  await answer(page, false);
  expect(await count(page, "save_config")).toBe(0);
});

test("Cho Sẵn sàng stops when the host's Role changes between the click and OK", async ({ page }) => {
  await openRoles(page, { agentDefs: { agents: [record("po")] } });
  const s = section(page);
  await expect(btn(s, "Cho Sẵn sàng")).toBeEnabled();
  await btn(s, "Cho Sẵn sàng").click();
  // the box is open and the host's Role is changed (another window): the owner's OK approves what the box showed, which is no longer the Role that runs
  await expect(page.locator("[data-confirm]")).toBeVisible();
  await setFake(page, { hostRoles: [sendable("po", { instruction: "Changed on the host while the box was open" })] });
  const reads = await count(page, "role_list");
  await page.locator("[data-confirm]").getByRole("button").nth(1).click();
  await calledMore(page, "role_list", reads);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  await expect(s.getByRole("alert")).toBeVisible();
  await expect(s).toContainText("Khác host");
  await noSends(page);
});

test("in English the buttons say Pause and End, and only the states say Paused and Ended", async ({ page }) => {
  const w = (s: string) => translate("en", s);
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(page, { agentDefs: { agents: [available("po"), paused("qa"), record("tester", { state: "terminated" })] } });
  await page.getByRole("button", { name: w("Cài đặt") }).click();
  await page
    .getByRole("navigation", { name: w("Mục cài đặt") })
    .getByRole("button", { name: "Framework" })
    .click();
  await page
    .getByRole("group", { name: w("Phần của Framework") })
    .getByRole("button", { name: /^Role/ })
    .click();
  const pick = async (name: string) => {
    await page
      .getByRole("list", { name: w("Danh sách") })
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .click();
    return page.getByRole("region", { name, exact: true }).getByRole("region", { name: w(L.region), exact: true });
  };
  const po = await pick("Product Owner");
  await expect(btn(po, "Pause")).toBeVisible({ timeout: 4000 });
  await expect(btn(po, "End")).toBeVisible();
  await expect((await pick("QA / QC Engineer")).getByText("Paused", { exact: true })).toBeVisible();
  await expect((await pick("Live Tester")).getByText("Ended", { exact: true })).toBeVisible();
});
