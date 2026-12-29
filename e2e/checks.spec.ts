import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";

// V4-1 / IKE-411: the check list of a repo and its approval (docs/v4-quality-gates-spec.md AC1, AC2, AC3, AC7, AC9, AC10; 11.3, 11.5, 11.6).
// Written from the spec before the card exists. The mock stores what it is sent: splitting a command and refusing it are the host's (Rust).

const REPO = "/r/app";
const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };

const NO_FENCE = "Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn.";
const OLD_HOST = "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const VOID = "Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại.";
const CHANGED = "Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại.";
const APPROVED = "Đã duyệt.";
const NETWORK = "Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại.";
const DUPLICATE = "Hai kiểm tra trùng tên.";
const FENCE_CHANGED = "Cách host rào lệnh vừa đổi, hãy xem lại rồi duyệt.";

const check = (name: string, command: string, minutes = 10, required = true) => ({ name, command, minutes, required });
const approved = (over: Record<string, unknown> = {}) => ({
  id: "cl-1",
  repo: REPO,
  checks: [check("typecheck", "npx tsc --noEmit", 5), check("lint", "npm run lint", 7, false)],
  prepare: "npm ci",
  state: "approved",
  approvedAt: "2026-12-25T09:00:00Z",
  ...over,
});
/** A host with the cap `checks`, holding these lists. */
// `results` makes the mock's host one that runs checks (`canRun`).
const holds = (lists: unknown[] = [], canFence = true) => ({ canFence, lists, results: {} });

/** The card of the repo `app`, under Cài đặt > Worktree. */
async function openCard(page: Page, fake: Record<string, unknown>, [settings, sections] = ["Cài đặt", "Mục cài đặt"]) {
  await installTauri(page, fake as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.locator("aside").getByRole("button", { name: "app", exact: true }).click();
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("navigation", { name: sections }).getByRole("button", { name: "Worktree", exact: true }).click();
  const card = page.getByTestId("checks-card");
  await expect(card).toBeVisible();
  return card;
}

const rows = (page: Page) => page.locator('[data-testid^="checks-row-"]');
/** The fields of one row; the agreed ids stop at the row, so these go by label and role. */
const fields = (row: Locator) => ({
  name: row.getByLabel(/^Tên/),
  command: row.getByLabel(/^Lệnh/),
  minutes: row.getByLabel(/phút/),
  required: row.getByRole("switch"),
});
const state = (page: Page) => page.getByTestId("checks-state");
const prepare = (page: Page) => page.getByTestId("checks-prepare");
const save = (page: Page) => page.getByTestId("checks-save");
const ask = (page: Page) => page.getByTestId("checks-ask");
const yes = (page: Page) => page.getByTestId("checks-ask-yes");
const saves = async (page: Page) => (await callsTo(page, "host_check_save")).map((c) => c.args);
const reads = async (page: Page) => (await callsTo(page, "host_check_list")).length;

async function addCheck(page: Page, name: string, command: string) {
  const before = await rows(page).count();
  await page.getByTestId("checks-add").click();
  await expect(rows(page)).toHaveCount(before + 1);
  const row = fields(rows(page).nth(before));
  await row.name.fill(name);
  await row.command.fill(command);
  return row;
}

test("AC2: a double press of Lưu và duyệt reads the list once and asks once", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds() } });
  await addCheck(page, "test", "npm test");
  await page.evaluate(() => void ((window as any).__fake.state.hostFault = { local: { host_check_list: { delayMs: 500 } } }));
  const before = await reads(page);
  await save(page).dblclick();
  await expect(ask(page)).toBeVisible();
  await page.waitForTimeout(700);
  expect(await reads(page)).toBe(before + 1);
  await expect(ask(page)).toHaveCount(1);
  expect(await saves(page)).toHaveLength(0);
});

test("AC1, AC7: the stored list is shown as approved, and every edit of it reads unsaved until discarded", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } });
  await expect(rows(page)).toHaveCount(2);
  const first = fields(rows(page).nth(0));
  const second = fields(rows(page).nth(1));
  await expect(first.name).toHaveValue("typecheck");
  await expect(first.command).toHaveValue("npx tsc --noEmit");
  await expect(first.minutes).toHaveValue("5");
  await expect(first.required).toBeChecked();
  await expect(second.name).toHaveValue("lint");
  await expect(second.required).not.toBeChecked();
  await expect(prepare(page)).toHaveValue("npm ci");
  await expect(state(page)).toContainText("Đã duyệt");
  await expect(card).toContainText(APPROVED);
  await expect(card).not.toContainText(OLD_HOST);
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);

  const edits = [
    () => first.name.fill("types"),
    () => first.command.fill("npx tsc -b"),
    () => first.minutes.fill("6"),
    () => first.required.click(),
    () => prepare(page).fill("npm install"),
  ];
  for (const edit of edits) {
    await edit();
    await expect(card.getByText("Chưa lưu").first()).toBeVisible();
    await page.getByTestId("checks-discard").click();
    await expect(card.getByText("Chưa lưu")).toHaveCount(0);
  }
  await expect(first.name).toHaveValue("typecheck");
  await expect(first.command).toHaveValue("npx tsc --noEmit");
  await expect(first.minutes).toHaveValue("5");
  await expect(first.required).toBeChecked();
  await expect(prepare(page)).toHaveValue("npm ci");
  await expect(state(page)).toContainText("Đã duyệt");
  expect(await saves(page)).toEqual([]);
});

test("AC2, AC3: guessed commands are unsaved rows, and only the yes of the question sends exactly what it showed, in its order", async ({ page }) => {
  const main = "/Users/me/code/app";
  const card = await openCard(page, { checkLists: { local: { ...holds(), main } }, repoScripts: { install: "npm ci", test: "npm test" } });
  await expect(rows(page)).toHaveCount(1);
  const guessed = fields(rows(page).nth(0));
  await expect(guessed.name).toHaveValue("test");
  await expect(guessed.command).toHaveValue("npm test");
  await expect(prepare(page)).toHaveValue("npm ci");
  await expect(card.getByText("Chưa lưu").first()).toBeVisible();

  const added = await addCheck(page, "lint", "npm run lint");
  await expect(added.required).toBeChecked();
  await expect(added.minutes).toHaveValue("10");
  await added.minutes.fill("3");
  await added.required.click();
  await guessed.minutes.fill("8");

  await save(page).click();
  await expect(ask(page)).toContainText(main);
  // the preparing command counts
  await expect(ask(page)).toContainText("Đúng 3 lệnh này, không qua shell");
  // each check's limit, and the preparing command's fixed one
  await expect(ask(page)).toContainText(/\b8 phút/);
  await expect(ask(page)).toContainText(/\b3 phút/);
  await expect(ask(page)).toContainText("tối đa 10 phút");
  const asked = await ask(page).innerText();
  const at = ["npm ci", "npm test", "npm run lint"].map((command) => asked.indexOf(command));
  expect(at[0]).toBeGreaterThanOrEqual(0);
  expect(at[1]).toBeGreaterThan(at[0]);
  expect(at[2]).toBeGreaterThan(at[1]);
  await expect(ask(page)).not.toContainText(NO_FENCE);
  await expect(ask(page)).not.toContainText("chưa chạy kiểm tra");
  expect(await saves(page)).toEqual([]);

  await ask(page).getByRole("button", { name: "Hủy" }).click();
  await expect(ask(page)).toBeHidden();
  await expect(added.command).toHaveValue("npm run lint");
  expect(await saves(page)).toEqual([]);

  await save(page).click();
  await yes(page).click();
  await expect(card).toContainText(APPROVED);
  await expect(state(page)).toContainText("Đã duyệt");
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);
  const sent = await saves(page);
  expect(sent).toHaveLength(1);
  // no `hostId` for this machine, and no key beside the contract's: the Rust args refuse unknown fields
  expect(sent[0].hostId ?? null).toBeNull();
  expect(Object.keys(sent[0]).filter((k) => k !== "hostId")).toEqual(["args"]);
  expect(sent[0].args).toEqual({
    repo: main,
    checks: [check("test", "npm test", 8), check("lint", "npm run lint", 3, false)],
    prepare: "npm ci",
    canFence: true,
  });
});

test("AC3: on a host that cannot fence the question says so, and a hostile name and command are only text", async ({ page }) => {
  const name = "<b>boom</b>";
  const command = "echo '<img src=x onerror=window.__pwned=1>'";
  await openCard(page, { checkLists: { local: holds([approved({ checks: [check(name, command)], prepare: null })], false) } });
  const row = fields(rows(page).nth(0));
  await expect(row.command).toHaveValue(command);
  await row.minutes.fill("11");
  await save(page).click();
  await expect(ask(page)).toContainText(NO_FENCE);
  await expect(ask(page)).toContainText(command);
  await expect(ask(page)).toContainText(name);
  await expect(ask(page).locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  await yes(page).click();
  await expect.poll(async () => (await saves(page)).map((s) => s.args.canFence)).toEqual([false]);
});

test("11.3: a refusal keeps what was typed, and a changed fence reads the list again and asks again", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: { ...holds([approved()]), refuse: { code: "invalid_args", message: DUPLICATE } } } });
  const first = fields(rows(page).nth(0));
  await first.command.fill("npx tsc -b");
  await save(page).click();
  await yes(page).click();
  await expect(card).toContainText(DUPLICATE);
  await expect(first.command).toHaveValue("npx tsc -b");
  await expect(card.getByText("Chưa lưu").first()).toBeVisible();

  // the fence goes away on the host while the question stands with `canFence: true`
  await save(page).click();
  await expect(ask(page)).not.toContainText(NO_FENCE);
  await page.evaluate(() => ((window as any).__fake.state.checkLists.local.canFence = false));
  const before = await reads(page);
  await yes(page).click();
  await expect.poll(() => reads(page)).toBeGreaterThan(before);
  await expect(ask(page)).toContainText(NO_FENCE);
  await expect(page.getByText(FENCE_CHANGED).first()).toBeVisible();
  await yes(page).click();
  await expect(card).toContainText(APPROVED);
  await expect(first.command).toHaveValue("npx tsc -b");
  expect((await saves(page)).map((s) => s.args.canFence)).toEqual([true, true, false]);
});

test("AC9: a void approval reads as to be approved again, and can be without an edit", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved({ state: "void", void: "fence" })]) } });
  await expect(state(page)).toContainText("Cần duyệt lại");
  await expect(card).toContainText(VOID);
  await expect(card).not.toContainText(APPROVED);
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);
  await save(page).click();
  await expect(ask(page)).toContainText("npx tsc --noEmit");
  await yes(page).click();
  await expect(card).toContainText(APPROVED);
  await expect(card).not.toContainText(VOID);
  expect(await saves(page)).toHaveLength(1);
});

test("11.4: a list approved before checks had network rules says so, and can be approved again without an edit", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved({ state: "void", void: "network" })]) } });
  await expect(state(page)).toContainText("Cần duyệt lại");
  await expect(card).toContainText(NETWORK);
  await expect(card).not.toContainText(VOID);
  await expect(card).not.toContainText(CHANGED);
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);
  await save(page).click();
  await expect(ask(page)).toContainText("npx tsc --noEmit");
  await expect(ask(page)).not.toContainText("mạng");
  await yes(page).click();
  await expect(card).toContainText(APPROVED);
  await expect(card).not.toContainText(NETWORK);
  expect(await saves(page)).toHaveLength(1);
});

test("11.4: a list that changed outside the app says so, and gets no suggestion even when it holds no check", async ({ page }) => {
  const list = approved({ state: "void", void: "changed", checks: [], prepare: null });
  const card = await openCard(page, { checkLists: { local: holds([list]) }, repoScripts: { install: "npm ci", test: "npm test" } });
  await expect(state(page)).toContainText("Cần duyệt lại");
  await expect(card).toContainText(CHANGED);
  await expect(card).not.toContainText(VOID);
  await expect(card).not.toContainText(APPROVED);
  await expect(rows(page)).toHaveCount(0);
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);
});

const MOVED = "Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại.";
const NEW_PATH = "/r/app-new";

test("11.3: a folder that became another repo refuses the save; with the list gone the question names the new path and the typed rows are kept", async ({
  page,
}) => {
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } });
  const command = fields(rows(page).nth(0)).command;
  await command.fill("npx tsc -b");
  await page.evaluate((main) => ((window as any).__fake.state.checkLists.local.main = main), NEW_PATH);
  await save(page).click();
  await expect(ask(page)).toContainText(REPO);
  await yes(page).click();
  await expect(card).toContainText(MOVED);
  await expect(command).toHaveValue("npx tsc -b");

  // the list is removed elsewhere (another window): the card still names the old path once, and the refusal of that brings the new one
  await page.evaluate(() => ((window as any).__fake.state.checkLists.local.lists = []));
  await save(page).click();
  await yes(page).click();
  await expect(card).toContainText("Thư mục này không còn là repo vừa hỏi.");
  await save(page).click();
  await expect(ask(page)).toContainText(NEW_PATH);
  await expect(command).toHaveValue("npx tsc -b");
  await yes(page).click();
  await expect(card).toContainText(APPROVED);
  await expect(command).toHaveValue("npx tsc -b");
  expect((await saves(page)).map((s) => s.args.repo)).toEqual([REPO, REPO, NEW_PATH]);
});

for (const own of [false, true]) {
  test(`11.3: after a removal the card shows the new path ${own ? "and that repo's own list" : "with no list"}, and names it in the next question`, async ({
    page,
  }) => {
    const theirs = approved({ id: "cl-2", repo: NEW_PATH, checks: [check("other", "make other")], prepare: null });
    const card = await openCard(page, { checkLists: { local: holds(own ? [approved(), theirs] : [approved()]) } });
    await expect(rows(page)).toHaveCount(2);
    await page.evaluate((main) => ((window as any).__fake.state.checkLists.local.main = main), NEW_PATH);
    for (const left of [1, 0]) {
      await rows(page).nth(0).getByRole("button", { name: /^Xóa/ }).click();
      await expect(rows(page)).toHaveCount(left);
    }
    await prepare(page).fill("");
    await save(page).click();
    await yes(page).click();
    await expect(card).toContainText(NEW_PATH);
    await expect(rows(page)).toHaveCount(own ? 1 : 0);
    if (own) await expect(fields(rows(page).nth(0)).command).toHaveValue("make other");
    await addCheck(page, "test", "npm test");
    await save(page).click();
    await expect(ask(page)).toContainText(NEW_PATH);
    await yes(page).click();
    await expect(card).toContainText(APPROVED);
    expect((await saves(page)).map((s) => s.args.repo)).toEqual([REPO, NEW_PATH]);
  });
}

test("11.3: a save shows that it works, and one with no answer reads the list again", async ({ page }) => {
  const card = await openCard(page, {
    checkLists: { local: { ...holds([approved()]), lose: true } },
    hostFault: { local: { host_check_save: { delayMs: 3000 } } },
  });
  await fields(rows(page).nth(0)).command.fill("npx tsc -b");
  await save(page).click();
  const before = await reads(page);
  await yes(page).click();
  // no second press while it works, on the question's button or on the card's
  await expect.poll(async () => ((await ask(page).isVisible()) ? yes(page) : save(page)).isEnabled(), { timeout: 1000 }).toBe(false);
  await expect.poll(() => reads(page), { timeout: 10_000 }).toBeGreaterThan(before);
  await expect(card).toContainText(APPROVED);
  await expect(card.getByText("Chưa lưu")).toHaveCount(0);
  await expect(fields(rows(page).nth(0)).command).toHaveValue("npx tsc -b");
  expect(await saves(page)).toHaveLength(1);
});

test("11.3: deleting every check and the preparing command removes the list, after the question", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } });
  await expect(rows(page)).toHaveCount(2);
  for (const left of [1, 0]) {
    await rows(page).nth(0).getByRole("button", { name: /^Xóa/ }).click();
    await expect(rows(page)).toHaveCount(left);
  }
  await prepare(page).fill("");
  await expect(card.getByText("Chưa lưu").first()).toBeVisible();
  await expect(save(page)).toHaveText("Bỏ danh sách");
  await save(page).click();
  expect(await saves(page)).toEqual([]);
  await yes(page).click();
  await expect.poll(async () => (await saves(page)).map((s) => s.args)).toEqual([{ repo: REPO, checks: [], prepare: null, canFence: true }]);
  await expect(card).not.toContainText(APPROVED);
});

test("AC10: an older host is named as such, and nothing can be saved to it", async ({ page }) => {
  const card = await openCard(page, { repoScripts: { install: "npm ci", test: "npm test" } });
  await expect(card).toContainText(OLD_HOST);
  await expect(page.locator('[data-testid="checks-save"]:enabled')).toHaveCount(0);
  expect(await saves(page)).toEqual([]);
});

test("AC10: a host that keeps the list and cannot run it says so after Đã duyệt", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: { canFence: true, lists: [approved()] } } });
  await expect(state(page)).toHaveText(`${APPROVED} ${OLD_HOST}`);
  await fields(rows(page).nth(0)).minutes.fill("9");
  await save(page).click();
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).not.toContainText("chưa chạy kiểm tra");
  await yes(page).click();
  await expect(card).toContainText(OLD_HOST);
});

test("11.5: a host that is not ready is not called an older one", async ({ page }) => {
  const card = await openCard(page, { hostDown: "host không khởi động được", checkLists: { local: holds() } });
  // the spec gives this state no sentence of its own ("as today"): these are the words of the screen
  await expect(card).toContainText("Host chưa sẵn sàng");
  await expect(card).not.toContainText(OLD_HOST);
  await expect(page.locator('[data-testid="checks-save"]:enabled')).toHaveCount(0);
  expect(await saves(page)).toEqual([]);
});

test("AC1: the ports of a check of a remote host are of that host", async ({ page }) => {
  const card = await openCard(page, { hosts: [H1], checkLists: { local: holds(), h1: { ...holds(), main: "/data/app" } } });
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  const path = card.getByRole("textbox", { name: "Đường dẫn repo trên host", exact: true });
  await path.fill("/srv/app");
  await path.press("Enter");
  await page.getByTestId("checks-add").click();
  await expect(card.getByRole("textbox", { name: "Mở cổng trên host này", exact: true })).toBeVisible();
});

test("AC1, AC2: a remote host has its own list, with no suggestion, and is saved to by its id", async ({ page }) => {
  const checkLists = { local: holds(), h1: { ...holds(), main: "/data/app" } };
  const card = await openCard(page, { hosts: [H1], checkLists, repoScripts: { install: "npm ci", test: "npm test" } });
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  const path = card.getByRole("textbox", { name: "Đường dẫn repo trên host", exact: true });
  await path.fill("/srv/app");
  await path.press("Enter");

  await expect.poll(async () => (await callsTo(page, "host_check_list")).some((c) => c.args?.hostId === "h1")).toBe(true);
  await expect(page.getByTestId("checks-add")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  // no preparing field in an empty list is as good as an empty one
  const prepared = await page.locator('[data-testid="checks-prepare"]').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value));
  expect(prepared.filter(Boolean)).toEqual([]);

  await addCheck(page, "test", "make test");
  await save(page).click();
  await expect(ask(page)).toContainText("/data/app");
  await yes(page).click();
  await expect
    .poll(() => saves(page))
    .toEqual([{ hostId: "h1", args: { repo: "/data/app", checks: [check("test", "make test")], prepare: null, canFence: true } }]);
});

test("a remote host that cannot fence is called a host, on the card", async ({ page }) => {
  const checkLists = { local: holds(), h1: { ...holds([], false), main: "/data/app" } };
  const card = await openCard(page, { hosts: [H1], checkLists });
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  const path = card.getByRole("textbox", { name: "Đường dẫn repo trên host", exact: true });
  await path.fill("/srv/app");
  await path.press("Enter");
  await expect(card).toContainText("Host này không rào được lệnh kiểm tra");
  await expect(card).not.toContainText("Máy này không rào");
});

const RUNS_UNFENCED = "Lệnh Bash của agent không chạy được trên máy này. AppArmor";
const CHECKS_FENCED = "Kiểm tra đã có hàng rào. Lần chạy agent thì chưa: lệnh Bash của agent không chạy được trên máy này";

for (const [what, list, said] of [
  ["runs checks", holds(), CHECKS_FENCED],
  // WSL, an unsupported processor, an older host
  ["runs none", { ...holds(), results: undefined }, RUNS_UNFENCED],
] as const)
  test(`Q7: a host without nested user namespaces that ${what} says of its fence only what is so`, async ({ page }) => {
    const card = await openCard(page, { hosts: [H1], checkLists: { local: list }, sandbox: { missing: "userns" } });
    await expect(card).toBeVisible();
    const settings = page.getByRole("region", { name: "Cài đặt" });
    await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
    const why = settings.getByTestId("sandbox-unfenced");
    await expect(why).toContainText(said);
    // a remote host's caps are not held by the page: the shorter sentence, whatever this machine's host does
    await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
    await page.getByRole("option", { name: "build-01" }).click();
    await expect(why).toContainText(RUNS_UNFENCED.replace("máy này", "host này"));
    await expect(why).not.toContainText("Kiểm tra đã có hàng rào");
  });

for (const tool of ["bubblewrap", "socat"])
  test(`a remote host without ${tool} is called a host, this machine a machine`, async ({ page }) => {
    const card = await openCard(page, { hosts: [H1], sandbox: { missing: tool } });
    await expect(card).toBeVisible();
    const settings = page.getByRole("region", { name: "Cài đặt" });
    await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
    const why = settings.getByTestId("sandbox-unfenced");
    await expect(why).toContainText(`Máy này thiếu ${tool}`);
    await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
    await page.getByRole("option", { name: "build-01" }).click();
    await expect(why).toContainText(`Host này thiếu ${tool}`);
    await expect(why).not.toContainText("Máy này");
  });

const LEAVES = [
  { how: "clearing the search", leave: (page: Page) => page.getByRole("searchbox", { name: "Tìm cài đặt" }).fill("") },
  { how: "opening a search result", leave: (page: Page) => page.getByRole("button", { name: /Kiểm tra viên/ }).click() },
];
for (const { how, leave } of LEAVES) {
  test(`AC7: an edit made in the settings search is asked about before ${how}, and staying keeps it`, async ({ page }) => {
    // a role the search finds beside the card
    const role = { ...SEED_ROLES[0], id: "checker", name: "Kiểm tra viên", builtin: false };
    const framework = JSON.stringify({ version: 1, roles: [...SEED_ROLES, role], workflows: SEED_WORKFLOWS, bindings: [] });
    await openCard(page, { checkLists: { local: holds([approved()]) }, framework });
    const search = page.getByRole("searchbox", { name: "Tìm cài đặt" });
    await search.fill("kiểm tra");
    const command = fields(rows(page).nth(0)).command;
    await command.fill("npx tsc -b");

    await leave(page);
    const question = page.locator("[data-confirm]");
    await expect(question).toContainText("Bỏ thay đổi chưa lưu");
    // cancel is the first button of the in-app confirm
    await question.getByRole("button").first().click();
    await expect(question).toHaveCount(0);
    await expect(search).toHaveValue("kiểm tra");
    await expect(command).toHaveValue("npx tsc -b");
  });
}

for (const { how, leave } of [{ how: "Quay lại", leave: (page: Page) => page.getByRole("button", { name: "Quay lại" }).click() }, ...LEAVES]) {
  for (const goes of [false, true])
    test(`AC7: leaving (${how}) asked about while the host is read is answered first: ${goes ? "leaving asks no approval" : "staying asks it then"}`, async ({
      page,
    }) => {
      const role = { ...SEED_ROLES[0], id: "checker", name: "Kiểm tra viên", builtin: false };
      const framework = JSON.stringify({ version: 1, roles: [...SEED_ROLES, role], workflows: SEED_WORKFLOWS, bindings: [] });
      await openCard(page, { checkLists: { local: holds([approved()]) }, framework });
      await page.getByRole("searchbox", { name: "Tìm cài đặt" }).fill("kiểm tra");
      await fields(rows(page).nth(0)).command.fill("npx tsc -b");
      await page.evaluate(() => {
        const w = window as any;
        const invoke = w.__TAURI_INTERNALS__.invoke;
        w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
          c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
      });
      await save(page).click();
      await expect(save(page)).toHaveText("Đang đọc…");

      await leave(page);
      const question = page.locator("[data-confirm]");
      await expect(question).toContainText("Bỏ thay đổi chưa lưu");
      await page.evaluate(() => (window as any).__release());
      await expect(save(page)).toHaveText("Lưu và duyệt");
      await page.waitForTimeout(200);
      await expect(ask(page)).toHaveCount(0);

      // cancel is the first button of the in-app confirm, leaving is the last
      const answer = question.getByRole("button")[goes ? "last" : "first"]();
      await answer.click();
      await expect(question).toHaveCount(0);
      // the search field takes the focus back after its question: the approval one comes once it is left
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      if (!goes) return expect(ask(page)).toContainText("npx tsc -b");
      await page.waitForTimeout(200);
      await expect(ask(page)).toHaveCount(0);
    });
}

test("AC1: the card reads in English", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } }, ["Settings", "Settings sections"]);
  await expect(state(page)).toHaveText("Approved.");
  await expect(save(page)).toHaveText("Save and approve");
  await expect(card).not.toContainText("Đã duyệt");
});

const OUTSIDE = "Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra.";
/** No part of the form is there: nothing can be typed, added or saved. */
async function noForm(page: Page) {
  await expect(rows(page)).toHaveCount(0);
  for (const part of [prepare(page), page.getByTestId("checks-add"), save(page), page.getByTestId("checks-discard")]) await expect(part).toHaveCount(0);
}
const main = (page: Page, host: string, path?: string | null) =>
  page.evaluate(([host, path]) => ((window as any).__fake.state.checkLists[host as string].main = path), [host, path] as const);

test("11.3: a folder outside git reads so in place of the form, and another repo can still be picked", async ({ page }) => {
  const checkLists = { local: { ...holds(), main: null } };
  const card = await openCard(page, { checkLists, recent: ["/r/app", "/r/web"], repoScripts: { install: "npm ci", test: "npm test" } });
  await expect(card).toContainText(OUTSIDE);
  await noForm(page);
  await main(page, "local", undefined);
  await card.getByRole("combobox", { name: "Repo", exact: true }).click();
  await page.getByRole("option", { name: "web" }).click();
  await expect(page.getByTestId("checks-add")).toBeVisible();
  await expect(card).not.toContainText(OUTSIDE);
  expect(await saves(page)).toEqual([]);
});

test("11.3: a remote host's typed path outside git reads so in place of the form, and another path can still be typed", async ({ page }) => {
  const card = await openCard(page, { hosts: [H1], checkLists: { local: holds(), h1: { ...holds(), main: null } } });
  await page.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  const path = card.getByRole("textbox", { name: "Đường dẫn repo trên host", exact: true });
  await path.fill("/srv/notes");
  await path.press("Enter");
  await expect(card).toContainText(OUTSIDE);
  await noForm(page);
  await main(page, "h1", undefined);
  await path.fill("/srv/app");
  await path.press("Enter");
  await expect(page.getByTestId("checks-add")).toBeVisible();
  await expect(card).not.toContainText(OUTSIDE);
  expect(await saves(page)).toEqual([]);
});

// ---- the ports of a check (10.7, V4-2)

const PORTS_LINE = "Chỉ cần khi host là macOS và kiểm tra tự mở máy chủ ở cổng cố định. Trên Linux, kiểm tra luôn có mạng riêng.";
const portsField = (row: Locator) => row.getByRole("textbox", { name: "Mở cổng trên máy này", exact: true });

test("10.7: typed ports are sent sorted, the question names them by check, and a check with none sends no key", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  const field = portsField(rows(page).nth(0));
  await expect(field).toHaveValue("");
  await expect(rows(page).nth(0)).toContainText(PORTS_LINE);
  await field.fill("5173, 4173");
  await expect(state(page)).toContainText("Chưa lưu");
  await save(page).click();
  await expect(ask(page)).toContainText("tối đa 5 phút · mở cổng 4173, 5173");
  await expect(ask(page).getByText(/mở cổng/)).toHaveCount(1);
  await yes(page).click();
  await expect(state(page)).toHaveText(APPROVED);
  await expect(field).toHaveValue("4173, 5173");
  const [sent] = await saves(page);
  expect(sent.args.checks[0].localPorts).toEqual([4173, 5173]);
  expect(sent.args.checks[1]).not.toHaveProperty("localPorts");
});

test("10.7: ports the host would refuse are said under the check, and nothing can be saved", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  const row = rows(page).nth(0);
  const many = Array.from({ length: 21 }, (_, i) => 2000 + i).join(", ");
  for (const [typed, said] of [
    ["80", "Cổng phải từ 1024 đến 65535."],
    ["4173, 4173", "Một cổng được khai hai lần."],
    [many, "Mỗi kiểm tra mở tối đa 20 cổng."],
  ]) {
    await portsField(row).fill(typed);
    await expect(row).toContainText(said);
    await expect(save(page)).toBeDisabled();
  }
  await portsField(row).fill("");
  await expect(row).not.toContainText("cổng.");
  expect(await saves(page)).toEqual([]);
});

test("10.8: a host that cannot run checks is not offered ports", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: { canFence: true, lists: [approved()] } } });
  await expect(rows(page)).toHaveCount(2);
  await expect(portsField(card)).toHaveCount(0);
  await expect(card).not.toContainText(PORTS_LINE);
});

test("10.8: ports sent to a host that turned older read as an older host", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } });
  await portsField(rows(page).nth(0)).fill("4173");
  await page.evaluate(() => delete (window as any).__fake.state.checkLists.local.results);
  await save(page).click();
  await yes(page).click();
  await expect(card).toContainText(OLD_HOST);
  await expect(ask(page)).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
});

test("10.7: the ports read in English", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await openCard(page, { checkLists: { local: holds([approved()]) } }, ["Settings", "Settings sections"]);
  const row = rows(page).nth(0);
  const field = row.getByRole("textbox", { name: "Open ports on this machine", exact: true });
  await expect(row).toContainText("Needed only when the host is macOS");
  await field.fill("80");
  await expect(row).toContainText("A port is from 1024 to 65535.");
  await field.fill("4173");
  await save(page).click();
  await expect(ask(page)).toContainText("opens port 4173");
});

// ---- AC54, AC63 (10.7): what the card says by the host's system and reach

const LINUX = "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.";
const NET = "Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt.";
const NO_NET = "Lệnh kiểm tra chạy trong hàng rào và không có mạng.";

for (const [what, host, line] of [
  ["fences and runs", holds([approved()]), NET],
  ["fences and does not run", { canFence: true, lists: [approved()] }, NO_NET],
  ["cannot fence", holds([approved()], false), null],
  // WSL: its sandbox may fence, but it runs no check, so the question promises nothing
  ["fences but is a Linux host that runs none", { canFence: true, lists: [approved()], os: "linux" }, null],
] as const)
  test(`AC63: the question of a host that ${what} ends with its network line`, async ({ page }) => {
    await openCard(page, { checkLists: { local: host } });
    await fields(rows(page).nth(0)).minutes.fill("9");
    await save(page).click();
    await expect(ask(page)).toBeVisible();
    for (const said of [NET, NO_NET]) await expect(ask(page).getByText(said)).toHaveCount(said === line ? 1 : 0);
  });

test("AC63: the question of a removal has no network line", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved({ prepare: null, checks: [check("lint", "npm run lint", 7)] })]) } });
  await rows(page).nth(0).getByRole("button", { name: /^Xóa/ }).click();
  await save(page).click();
  await expect(ask(page)).toContainText("Bỏ danh sách kiểm tra");
  await expect(ask(page)).not.toContainText("hàng rào");
});

const hostNow = (page: Page, now: Record<string, unknown>) =>
  page.evaluate((patch) => Object.assign((window as any).__fake.state.checkLists.local, patch), now);

test("AC63: the question says what the host says when Lưu và duyệt is pressed, not when the card opened", async ({ page }) => {
  await openCard(page, { checkLists: { local: { canFence: false, lists: [approved()] } } });
  await fields(rows(page).nth(0)).minutes.fill("9");
  await hostNow(page, { canFence: true, results: {} });
  await save(page).click();
  await expect(ask(page).getByText(NET)).toBeVisible();
  await expect(ask(page).getByText(NO_NET)).toHaveCount(0);
});

for (const [what, now, line] of [
  ["runs checks", { results: {} }, NET],
  ["is a Linux host that runs none", { os: "linux" }, null],
] as const)
  test(`AC63: the question asked again after the fence changed reads a host that ${what}`, async ({ page }) => {
    await openCard(page, { checkLists: { local: holds([approved()], false) } });
    await hostNow(page, { results: null });
    await fields(rows(page).nth(0)).minutes.fill("9");
    await save(page).click();
    await expect(ask(page)).not.toContainText("trong hàng rào");
    await hostNow(page, { canFence: true, ...now });
    await yes(page).click();
    // no line: the question read again drops the warning of the old answer and says nothing of a fence
    if (line) await expect(ask(page).getByText(line)).toBeVisible();
    else for (const said of ["trong hàng rào", "không rào được"]) await expect(ask(page)).not.toContainText(said);
    await ask(page).getByRole("button", { name: "Hủy" }).click();
    await page.getByTestId("checks-discard").click();
    await expect(state(page)).toHaveText(line === NET ? APPROVED : `${APPROVED} ${LINUX}`);
  });

test("AC63: a host that cannot be read when Lưu và duyệt is pressed opens no question and says why", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: holds([approved()]) } });
  await fields(rows(page).nth(0)).minutes.fill("9");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === "host_check_list" ? Promise.reject({ code: "no_host", message: "host không trả lời" }) : invoke(c, a, o);
  });
  // by keyboard: WebKit gives a clicked button no focus to keep
  await save(page).press("Enter");
  await expect(card).toContainText("host không trả lời");
  await expect(ask(page)).toBeHidden();
  await expect(save(page)).toBeFocused();
});

test("AC63: a field edited while the host is read opens no question", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  const minutes = fields(rows(page).nth(0)).minutes;
  await minutes.fill("9");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
  });
  await save(page).click();
  await expect(save(page)).toHaveText("Đang đọc…");
  await minutes.fill("8");
  await page.evaluate(() => (window as any).__release());
  await expect(save(page)).toHaveText("Lưu và duyệt");
  await expect(ask(page)).toBeHidden();
  await expect(minutes).toHaveValue("8");
});

for (const [then, comes] of [
  ["left as it is", true],
  ["edited", false],
  ["discarded", false],
] as const)
  test(`AC63: a question waiting for the focused field to be left, which is then ${then}, ${comes ? "comes" : "is dropped"}`, async ({ page }) => {
    await openCard(page, { checkLists: { local: holds([approved()]) } });
    const minutes = fields(rows(page).nth(0)).minutes;
    await minutes.fill("9");
    await page.evaluate(() => {
      const w = window as any;
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
        c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
    });
    await save(page).click();
    await minutes.focus();
    await page.evaluate(() => (window as any).__release());
    await expect(save(page)).toHaveText("Lưu và duyệt");
    await page.waitForTimeout(200);
    await expect(ask(page)).toHaveCount(0);
    // by keyboard to the next field: between the two nothing is focused for a moment
    await page.keyboard.press("Shift+Tab");
    await expect(fields(rows(page).nth(0)).command).toBeFocused();
    await page.waitForTimeout(200);
    await expect(ask(page)).toHaveCount(0);
    if (then === "edited") await minutes.fill("8");
    if (then === "discarded") await page.getByTestId("checks-discard").click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(200);
    await expect(ask(page)).toHaveCount(comes ? 1 : 0);
  });

test("AC63: the card says it waits; the question opened from a button beside the field gives the focus back to it", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  const minutes = fields(rows(page).nth(0)).minutes;
  const waiting = page.getByText("Chưa lưu gì, đang chờ hỏi bạn");
  const next = page.getByRole("button", { name: "Thêm kiểm tra" });
  await minutes.fill("9");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
  });
  await save(page).click();
  await minutes.focus();
  await expect(waiting).toHaveCount(0);
  await page.evaluate(() => (window as any).__release());
  await expect(waiting).toBeVisible();
  await next.focus();
  await expect(ask(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await expect(waiting).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(ask(page)).toHaveCount(0);
  await expect(next).toBeFocused();
  expect(await saves(page)).toEqual([]);
});

test("AC63: a question that waited, opened with the keys nowhere, gives them to the state line and not to the save button", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  const minutes = fields(rows(page).nth(0)).minutes;
  await minutes.fill("9");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
  });
  await save(page).click();
  await minutes.focus();
  await page.evaluate(() => (window as any).__release());
  await expect(page.getByText("Chưa lưu gì, đang chờ hỏi bạn")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(ask(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(ask(page)).toHaveCount(0);
  await expect(state(page)).toBeFocused();
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  await expect(ask(page)).toHaveCount(0);
  expect(await saves(page)).toEqual([]);
});

test("AC63: a question that did not wait, opened with nothing focused, gives the focus to the state line", async ({ page }) => {
  await openCard(page, { checkLists: { local: holds([approved()]) } });
  await fields(rows(page).nth(0)).minutes.fill("9");
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) =>
      c === "host_check_list" ? new Promise((done) => (w.__release = () => done(invoke(c, a, o)))) : invoke(c, a, o);
  });
  await save(page).click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => (window as any).__release());
  await expect(ask(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask(page)).toHaveCount(0);
  await expect(state(page)).toBeFocused();
});

test("AC54: a Linux host that runs no check says so in its own words after Đã duyệt", async ({ page }) => {
  const card = await openCard(page, { checkLists: { local: { canFence: true, os: "linux", lists: [approved()] } } });
  await expect(state(page)).toHaveText(`${APPROVED} ${LINUX}`);
  await expect(card).not.toContainText(OLD_HOST);
  await expect(card).not.toContainText("linux");
});

for (const [os, off, runs, more, switched] of [
  ["linux", false, true, 1, 0],
  ["linux", true, true, 0, 1],
  // WSL: it runs no check, so nothing is warned of and no install is offered
  ["linux", false, false, 0, 0],
  ["windows", false, true, 0, 0],
] as const)
  test(`AC3: a ${os} host that cannot fence${off ? " with its sandbox off" : ""}${runs ? "" : " and runs none"}, on the card and in the question`, async ({
    page,
  }) => {
    const help = /Trên Linux, bubblewrap có thể chưa được cài hoặc đang bị AppArmor chặn\. Cách mở: Cài đặt › Agent, mục Sandbox\./;
    const offLine = /Sandbox đang tắt trong Cài đặt › Agent\./;
    const host = { ...holds([approved()], false), os, results: runs ? {} : undefined };
    await openCard(page, { checkLists: { local: host }, sandbox: { off } });
    const warned = os === "linux" && !runs ? 0 : 1;
    await expect(state(page)).toContainText("Đã duyệt");
    await expect(page.getByTestId("checks-card").getByText("Máy này không rào được lệnh kiểm tra")).toHaveCount(warned);
    await expect(page.getByTestId("checks-card").getByText(help)).toHaveCount(more);
    await expect(page.getByTestId("checks-card").getByText(offLine)).toHaveCount(switched);
    await fields(rows(page).nth(0)).minutes.fill("9");
    await save(page).click();
    await expect(ask(page)).toBeVisible();
    await expect(ask(page).getByText("Máy này không rào được lệnh kiểm tra")).toHaveCount(warned);
    await expect(ask(page).getByText(help)).toHaveCount(more);
    await expect(ask(page).getByText(offLine)).toHaveCount(switched);
  });
