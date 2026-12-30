import { expect, test, type Locator, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { t } from "./design-frame";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

// IKE-399, AC18 and AC19: what the page shows of a folder git does not read, and of a repo ikeTerm does not fetch by itself.
// Written from the contract (the table "What is shown"). The sentences are Rust's: the mock hands them over as Rust would.

const mod = isMacRun ? "Meta" : "Control";

// Stand-ins for Rust's sentences, of about their length: the page shows whatever text comes.
const PROGRAM =
  "ikeTerm không tự đọc thay đổi ở đây: một lý do thử nghiệm một lý do thử nghiệm một lý do thử nghiệm một lý do thử nghiệm một. Xem bằng git trong terminal.";
const MACHINE = "ikeTerm không chạy git ở đây: lý do thử A lý do thử A. Sửa hoặc xóa mục đó.";
const UNCHECKED = "ikeTerm không chạy git ở đây: lý do thử B lý do thử B lý do.";
const NO_FETCH =
  "ikeTerm không tự fetch repo này: một lý do thử nghiệm một lý do thử nghiệm một lý do thử nghiệm một lý. Các nút Fetch, Pull và Push vẫn dùng được.";
const EN_PROGRAM =
  "ikeTerm does not read the changes here by itself: a reason made up for the test a reason made up for the test a reason made up for the test a. Look with git in a terminal.";
const EN_NO_FETCH =
  "ikeTerm does not fetch this repo by itself: a reason made up for the test a reason made up for the test a reason. The Fetch, Pull and Push buttons still work.";

const unread = (sentence: string, ahead: number | null = null, behind: number | null = null) => ({ changed: null, ahead, behind, refused: sentence });
const counts = (changed: number, ahead: number, behind: number) => ({ changed, ahead, behind });
const CLEAN = counts(0, 0, 0);

async function boot(page: Page, fake: Fake = {}, seed: Record<string, string> = {}) {
  await installTauri(page, fake);
  await page.addInitScript((seed) => {
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v as string);
  }, seed);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

const aside = (page: Page) => page.locator("aside").first();
/** A worktree's row, or a repo's: the button that has the name alone. */
const row = (page: Page, name: string) => aside(page).getByRole("button", { name, exact: true });
/** The line around a row: its numbers and icons are beside the name. */
const line = (page: Page, name: string) => row(page, name).locator("xpath=..");
/** A sentence in the sidebar, whole in `title` whatever is cut on screen. */
const sentence = (page: Page, text: string) => aside(page).getByTitle(text, { exact: true }).filter({ hasText: text });
const box = async (l: Locator) => (await l.boundingBox())!;
/** The mark on a worktree's own line. */
const mark = (page: Page, name: string, text: string) => line(page, name).getByRole("img", { name: text, exact: true });
/** Where the first words of an element are drawn, without its padding. */
const textBox = (l: Locator) =>
  l.evaluate((e) => {
    const r = document.createRange();
    r.selectNodeContents(document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode()!);
    const { left, top, bottom } = r.getClientRects()[0];
    return { left, top, bottom };
  });
/** How many elements of the sidebar reach past its right edge; the resize handle does so by design. */
const pushedOut = (page: Page) =>
  aside(page).evaluate(
    (a) => [...a.querySelectorAll('*:not([role="separator"])')].filter((e) => e.getBoundingClientRect().right > a.getBoundingClientRect().right + 1).length,
  );
const focus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const openChanges = async (page: Page) => {
  await row(page, "app").click();
  await page.keyboard.press(`${mod}+Shift+g`);
};
/** A new Claude tab (pty 4000), and the Agents board. */
async function board(page: Page, lang: "vi" | "en" = "vi") {
  const w = lang === "vi" ? (s: string) => s : (s: string) => t(s);
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page
    .getByRole("group", { name: w("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  return (name: string) => page.locator("main").getByRole("region", { name: w(name), exact: true });
}
const IDLE = { 4000: { status: "idle", sessionId: "a", name: null } };

// ---- the sidebar: a worktree git does not read

for (const [kind, status, numbers] of [
  ["refused with ahead and behind known: both stay", unread(PROGRAM, 1, 3), "↑1 ↓3"],
  ["refused with nothing known: no number at all", unread(MACHINE), ""],
  ["refused with another sentence: no number at all", unread(UNCHECKED), ""],
] as const) {
  test(`AC18 sidebar, ${kind}; the row stays, with the sentence under it and no ±`, async ({ page }) => {
    await boot(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": status } });
    const said = sentence(page, status.refused);
    await expect(said).toBeVisible({ timeout: 10_000 });
    await expect(row(page, "t1")).toBeVisible();
    // under the name, and starting where the name does
    const [words, name] = [await textBox(said), await textBox(row(page, "t1"))];
    expect(words.top).toBeGreaterThanOrEqual(name.bottom);
    expect(Math.abs(words.left - name.left)).toBeLessThanOrEqual(2);
    await expect(line(page, "t1")).not.toContainText("±");
    await expect(line(page, "t1")).not.toContainText("0");
    if (numbers) await expect(line(page, "t1")).toContainText(numbers);
    else await expect(line(page, "t1")).not.toContainText(/[↑↓]/);
    await expect(mark(page, "t1", status.refused)).toBeVisible();
    if (numbers) expect((await box(mark(page, "t1", status.refused))).x).toBeGreaterThan((await box(line(page, "t1").getByText(numbers))).x);
    // only that worktree
    await expect(aside(page).getByTestId("worktree-refused")).toHaveCount(1);
    await expect(aside(page).getByRole("img", { name: status.refused, exact: true })).toHaveCount(1);
  });
}

test("AC18 sidebar: after a good poll the sentence goes and the numbers come back", async ({ page }) => {
  await boot(page, { worktreeStatus: { "/w/app/t1": unread(PROGRAM, 1, 0) } });
  await expect(sentence(page, PROGRAM)).toBeVisible({ timeout: 10_000 });
  await setFake(page, { worktreeStatus: { "/w/app/t1": counts(2, 1, 0) } });
  await expect(line(page, "t1")).toContainText("±2 ↑1", { timeout: 10_000 });
  await expect(aside(page).getByText(PROGRAM)).toHaveCount(0);
  await expect(aside(page).getByRole("img", { name: PROGRAM, exact: true })).toHaveCount(0);
});

test("AC18 sidebar, the narrowest width: a long sentence takes two lines, is whole in title, and pushes nothing out", async ({ page }) => {
  const long = `ikeTerm không chạy git ở đây: ${"rat-dai".repeat(30)}. Sửa hoặc xóa mục đó.`;
  await boot(page, { worktreeStatus: { "/w/app/t1": unread(long) } }, { "iketerm.sidebarWidth": "240" });
  const said = sentence(page, long);
  await expect(said).toBeVisible({ timeout: 10_000 });
  expect((await box(aside(page))).width).toBeLessThanOrEqual(241);
  const text = await said.evaluate((e) => {
    // the element that holds the words themselves
    while (e.firstElementChild && e.firstElementChild.textContent === e.textContent) e = e.firstElementChild as HTMLElement;
    return { height: e.clientHeight, all: e.scrollHeight, line: parseFloat(getComputedStyle(e).lineHeight) };
  });
  expect(text.height).toBeLessThanOrEqual(2 * text.line + 1);
  expect(text.all).toBeGreaterThan(text.height);
  expect(await pushedOut(page)).toBe(0);
  await expect(row(page, "t1")).toBeVisible();
});

test("AC18 sidebar, the narrowest width, the fullest row (primary, refused, not fetched): nothing overlaps or is pushed out", async ({ page }) => {
  const name = "feature/a-long-branch-name-of-the-primary";
  const worktrees = [
    { path: "/r/app", branch: name, isMain: true },
    { path: "/w/app/t1", branch: "t1", isMain: false },
  ];
  await boot(
    page,
    { worktrees, worktreeStatus: { "/r/app": { ...unread(PROGRAM, 12, 34), noFetch: NO_FETCH } }, worktreeDisk: { "/r/app": 12_345_678_901 } },
    { "iketerm.sidebarWidth": "240" },
  );
  await expect(mark(page, name, `${PROGRAM} ${NO_FETCH}`)).toBeVisible({ timeout: 10_000 });
  await expect(line(page, name)).toContainText("↑12 ↓34");
  await expect(line(page, name).getByRole("button", { name: NO_FETCH, exact: true })).toHaveCount(0);
  await expect(line(page, name).getByTitle("Worktree chính của repo")).toBeVisible();
  expect((await box(aside(page))).width).toBeLessThanOrEqual(241);
  const parts = await line(page, name).evaluate((l) =>
    [...l.children]
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => ({ left: r.left, right: r.right })),
  );
  expect(parts.length).toBeGreaterThanOrEqual(5);
  expect(parts.filter((p, i) => i > 0 && p.left < parts[i - 1].right - 0.5)).toEqual([]);
  expect(await pushedOut(page)).toBe(0);
  expect(parts.at(-1)!.right).toBeLessThanOrEqual((await box(line(page, name))).x + (await box(line(page, name))).width + 0.5);
  expect((await box(row(page, name))).width).toBeGreaterThanOrEqual(47);
});

test("AC18 sidebar, the narrowest width, edits and no fetch on a long primary row: the name ends in an ellipsis, nothing passes an edge", async ({ page }) => {
  const name = "feature/a-long-branch-name-of-the-primary";
  const worktrees = [{ path: "/r/app", branch: name, isMain: true }];
  await boot(
    page,
    { worktrees, worktreeStatus: { "/r/app": { ...counts(12, 12, 34), noFetch: NO_FETCH } }, worktreeDisk: { "/r/app": 12_345_678_901 } },
    { "iketerm.sidebarWidth": "240" },
  );
  await expect(line(page, name).getByRole("button", { name: NO_FETCH, exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(line(page, name)).toContainText("±12 ↑12 ↓34");
  const label = await row(page, name)
    .getByText(name)
    .evaluate((e) => ({
      cut: e.scrollWidth > e.clientWidth,
      overflow: getComputedStyle(e).textOverflow,
      past: e.getBoundingClientRect().right - e.parentElement!.getBoundingClientRect().right,
    }));
  expect(label).toMatchObject({ cut: true, overflow: "ellipsis" });
  expect(label.past).toBeLessThanOrEqual(0.5);
  expect((await box(row(page, name))).width).toBeGreaterThanOrEqual(47);
  const [right, parts] = await line(page, name).evaluate(
    (l) =>
      [
        l.getBoundingClientRect().right,
        [...l.children]
          .map((c) => c.getBoundingClientRect())
          .filter((r) => r.width > 0)
          .map((r) => ({ left: r.left, right: r.right })),
      ] as const,
  );
  expect(parts.filter((p, i) => i > 0 && p.left < parts[i - 1].right - 0.5)).toEqual([]);
  expect(parts.filter((p) => p.right > right + 0.5)).toEqual([]);
  expect(await pushedOut(page)).toBe(0);
});

test("AC18 sidebar, a refused row: the bottom 3 px of its button still open the worktree, not the sentence under it", async ({ page }) => {
  await boot(page, { worktreeStatus: { "/w/app/t1": unread(PROGRAM) } });
  await expect(sentence(page, PROGRAM)).toBeVisible({ timeout: 10_000 });
  const b = await box(row(page, "t1"));
  const x = b.x + b.width / 2;
  for (const up of [1, 2, 3]) {
    const hit = await row(page, "t1").evaluate((e, [x, y]) => e.contains(document.elementFromPoint(x, y)), [x, b.y + b.height - up]);
    expect(hit, `${up} px above the bottom`).toBe(true);
  }
  await page.mouse.click(x, b.y + b.height - 1);
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).map((c) => c.args.cwd)).toContain("/w/app/t1");
  await expect(sentence(page, PROGRAM)).toHaveAttribute("aria-expanded", "false");
});

// ---- the sidebar: a repo ikeTerm does not fetch

for (const [when, status, numbers] of [
  ["with all numbers zero", CLEAN, ""],
  ["beside the numbers", counts(1, 0, 2), "±1 ↓2"],
] as const) {
  test(`AC18 sidebar, no fetch: an icon ${when}, with the sentence as its label and title; gone after a good poll`, async ({ page }) => {
    await boot(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": { ...status, noFetch: NO_FETCH } } });
    const icon = aside(page).getByLabel(NO_FETCH, { exact: true });
    await expect(icon).toBeVisible({ timeout: 10_000 });
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveAttribute("title", NO_FETCH);
    await expect(icon.locator("svg.lucide-cloud-off")).toBeVisible();
    // on the worktree's own line, not under it
    const [i, r] = [await box(icon), await box(row(page, "t1"))];
    expect(Math.abs(i.y + i.height / 2 - (r.y + r.height / 2))).toBeLessThan(r.height / 2);
    if (numbers) await expect(line(page, "t1")).toContainText(numbers);
    await setFake(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": status } });
    await expect(icon).toHaveCount(0, { timeout: 10_000 });
  });
}

// ---- the sidebar: a repo whose worktrees git does not list

test("AC18 sidebar, list rejected from the start: the repo stays with the sentence under its name; a good list clears it", async ({ page }) => {
  await boot(page, { gitRejects: { "worktree_list /r/app": MACHINE } });
  const said = sentence(page, MACHINE);
  await expect(said).toBeVisible({ timeout: 10_000 });
  await expect(row(page, "app")).toBeVisible();
  await expect(row(page, "t1")).toHaveCount(0);
  expect((await box(said)).y).toBeGreaterThanOrEqual((await box(row(page, "app"))).y);
  await setFake(page, { gitRejects: {} });
  await focus(page);
  await expect(row(page, "t1")).toBeVisible({ timeout: 10_000 });
  await expect(aside(page).getByText(MACHINE)).toHaveCount(0);
});

test("AC18 sidebar, list rejected from the start, no focus: asked again within 15 s, and not again once it answers", async ({ page }) => {
  await page.clock.install();
  // the primary's own follow lists the repo again after a pull; off, so every list counted here is the sidebar's
  const off = { "iketerm.primarySync": "off" };
  await boot(page, { gitRejects: { "worktree_list /r/app": MACHINE }, worktreeStatus: { "/w/app/t1": counts(2, 1, 0) } }, off);
  await expect(sentence(page, MACHINE)).toBeVisible({ timeout: 10_000 });
  await expect(row(page, "t1")).toHaveCount(0);
  await setFake(page, { gitRejects: {} });
  await page.clock.runFor(15_000);
  await expect(row(page, "t1")).toBeVisible({ timeout: 1000 });
  await expect(aside(page).getByText(MACHINE)).toHaveCount(0);
  await expect(line(page, "t1")).toContainText("±2 ↑1", { timeout: 10_000 });
  const asked = async () => (await callsTo(page, "worktree_list")).filter((c) => c.args.repo === "/r/app").length;
  const [before, polled] = [await asked(), (await callsTo(page, "worktree_status")).length];
  await page.clock.runFor(16_000);
  expect((await callsTo(page, "worktree_status")).length).toBeGreaterThan(polled);
  expect(await asked()).toBe(before);
});

for (const [name, arrange, more] of [
  ["a slow one is not asked again meanwhile", (page: Page) => setFake(page, { hostFault: { local: { worktree_list: { never: true } } } } as never), 1],
  ["none is asked for a hidden window", (page: Page) => page.evaluate(() => Object.defineProperty(document, "hidden", { get: () => true })), 0],
] as const)
  test(`AC18 sidebar, list rejected, the retry: ${name}`, async ({ page }) => {
    await page.clock.install();
    await boot(page, { gitRejects: { "worktree_list /r/app": MACHINE } }, { "iketerm.primarySync": "off" });
    await expect(sentence(page, MACHINE)).toBeVisible({ timeout: 10_000 });
    const asked = async () => (await callsTo(page, "worktree_list")).filter((c) => c.args.repo === "/r/app").length;
    const before = await asked();
    await arrange(page);
    await page.clock.runFor(60_000);
    expect(await asked()).toBe(before + more);
  });

test("AC18 sidebar, list rejected, the retry: a repo that hangs does not stop the ask of another", async ({ page }) => {
  await page.clock.install();
  const gitRejects = { "worktree_list /r/app": MACHINE, "worktree_list /r/other": MACHINE };
  await boot(page, { recent: ["/r/app", "/r/other"], gitRejects }, { "iketerm.primarySync": "off" });
  await expect(sentence(page, MACHINE)).toHaveCount(2, { timeout: 10_000 });
  // from here the list of /r/app is never answered; /r/other is still refused
  await page.evaluate(() => {
    const tauri = (window as any).__TAURI_INTERNALS__;
    const invoke = tauri.invoke.bind(tauri);
    const asked: string[] = ((window as any).__asked = []);
    tauri.invoke = (cmd: string, args: any, options: any) => {
      if (cmd !== "worktree_list") return invoke(cmd, args, options);
      asked.push(args.repo);
      return args.repo === "/r/app" ? new Promise(() => {}) : invoke(cmd, args, options);
    };
  });
  await page.clock.runFor(15_000);
  await page.clock.runFor(15_000);
  const asked: string[] = await page.evaluate(() => (window as any).__asked);
  expect(asked.sort()).toEqual(["/r/app", "/r/other", "/r/other"]);
});

test("AC18 sidebar, list rejected from the start: asked once, not twice", async ({ page }) => {
  await page.clock.install();
  await boot(page, { gitRejects: { "worktree_list /r/app": MACHINE } });
  await expect(sentence(page, MACHINE)).toBeVisible({ timeout: 10_000 });
  await page.clock.runFor(1000);
  expect((await callsTo(page, "worktree_list")).filter((c) => c.args.repo === "/r/app")).toHaveLength(1);
});

test("AC18 sidebar, list rejected later: the last known worktrees stay, with the sentence; a good list clears it", async ({ page }) => {
  await boot(page);
  await expect(row(page, "t1")).toBeVisible();
  await setFake(page, { gitRejects: { "worktree_list /r/app": MACHINE } });
  await focus(page);
  await expect(sentence(page, MACHINE)).toBeVisible({ timeout: 10_000 });
  await expect(row(page, "t1")).toBeVisible();
  expect((await box(sentence(page, MACHINE))).y).toBeLessThan((await box(row(page, "t1"))).y);
  await setFake(page, { gitRejects: {} });
  await focus(page);
  await expect(aside(page).getByText(MACHINE)).toHaveCount(0, { timeout: 10_000 });
});

// ---- Changes

const CHANGED = { changes: [{ path: "src/a.ts", status: "M" }], diffs: { "src/a.ts": "@@ -1 +1 @@\n-old line\n+added line" } };

// a file that goes through a filter of git: its diff and its blame are refused with a sentence, the staged diff is not
const SAID = "a file that goes through a filter of git";
const FILTERED = { ...CHANGED, filtered: { "src/a.ts": SAID }, sources: { "src/a.ts": "new line\n" } };
const openFile = async (page: Page) => {
  await openChanges(page);
  await page.getByRole("button", { name: "src/a.ts", exact: true }).click();
};

test("Changes, a filtered file: the diff is the sentence with no hunk to stage; staging the whole file shows the staged diff", async ({ page }) => {
  await boot(page, FILTERED);
  await openFile(page);
  await expect(page.getByRole("alert").filter({ hasText: SAID })).toBeVisible();
  await expect(page.getByLabel("Diff src/a.ts")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stage hunk" })).toHaveCount(0);
  await page.getByRole("button", { name: "Stage src/a.ts", exact: true }).click({ force: true });
  await expect(page.getByLabel("Diff src/a.ts")).toContainText("added line");
  await expect(page.getByRole("button", { name: "Bỏ stage hunk" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: SAID })).toHaveCount(0);
  expect((await callsTo(page, "git_stage"))[0].args.files).toEqual(["src/a.ts"]);
});

test("Changes, a filtered file as source: no change mark, the sentence once, also with blame on, and nothing says unchanged", async ({ page }) => {
  await boot(page, FILTERED);
  await openFile(page);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const source = page.getByLabel("Source src/a.ts");
  await expect(source).toContainText("new line");
  const said = page.getByRole("alert").filter({ hasText: SAID });
  await expect(said).toHaveText(SAID);
  await expect(source.locator("[data-mark]")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "a.ts M" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Diff", exact: true })).toBeEnabled();
  await expect(page.getByTitle("File chưa đổi")).toHaveCount(0);
  await page.getByRole("button", { name: "Blame" }).click();
  await expect.poll(async () => (await callsTo(page, "git_blame")).length).toBeGreaterThan(0);
  await expect(source.locator("[data-blame]")).toHaveCount(0);
  await expect(said).toHaveCount(1);
  await expect(said).toHaveText(SAID);
});

test("Changes, blame of a filtered file: a new sentence of the change marks takes the old one of the blame with it", async ({ page }) => {
  await boot(page, FILTERED);
  await openFile(page);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.getByRole("button", { name: "Blame" }).click();
  await expect.poll(async () => (await callsTo(page, "git_blame")).length).toBeGreaterThan(0);
  const said = page.getByRole("alert").filter({ hasText: SAID });
  await expect(said).toHaveText(SAID);
  // the file was edited: the sentence names another size now
  await setFake(page, { filtered: { "src/a.ts": `${SAID}, 2 kB` } });
  await expect(said).toHaveText(`${SAID}, 2 kB`, { timeout: 10_000 });
});

test("Changes, a filtered file then another: its sentence does not stand over the next diff while that one is read", async ({ page }) => {
  const changes = [...CHANGED.changes, { path: "src/b.ts", status: "M" }];
  await boot(page, { ...FILTERED, changes });
  await openFile(page);
  await expect(page.getByRole("alert").filter({ hasText: SAID })).toBeVisible();
  await setFake(page, { hostFault: { local: { file_diff: { never: true } } } } as never);
  await page.getByRole("button", { name: "src/b.ts", exact: true }).click();
  await expect(page.getByRole("tab", { name: "b.ts M" })).toBeVisible();
  await expect(page.getByText("Đang tải…")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: SAID })).toHaveCount(0);
});

test("Changes, blame in a folder whose changes are refused: the sentence of the panel is not said again over the file", async ({ page }) => {
  const gitRejects = { "worktree_changes /r/app": MACHINE, "git_blame /r/app": MACHINE };
  await boot(page, { gitRejects, sources: { "src/a.ts": "new line\n" } });
  await openChanges(page);
  await page.getByRole("button", { name: "Sources" }).click();
  await page.getByRole("button", { name: "src", exact: true }).click();
  await page.getByRole("button", { name: "a.ts", exact: true }).click();
  await expect(page.getByLabel("Source src/a.ts")).toContainText("new line");
  await page.getByRole("button", { name: "Blame" }).click();
  await expect.poll(async () => (await callsTo(page, "git_blame")).length).toBeGreaterThan(0);
  await expect(page.getByLabel("Source src/a.ts").locator("[data-blame]")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: MACHINE })).toHaveCount(1);
});

for (const [name, status, said] of [
  ["another failure of the blame is said above the file too", "M", "fatal: unable to read the object"],
  ["a new file has no blame, and nothing is said of it", "?", ""],
] as const)
  test(`Changes, blame: ${name}`, async ({ page }) => {
    const gitRejects = { "git_blame /r/app": said || "fatal: no such path 'src/a.ts' in HEAD" };
    await boot(page, { changes: [{ path: "src/a.ts", status }], sources: { "src/a.ts": "new line\n" }, gitRejects });
    await openFile(page);
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await page.getByRole("button", { name: "Blame" }).click();
    await expect.poll(async () => (await callsTo(page, "git_blame")).length).toBeGreaterThan(0);
    const source = page.getByLabel("Source src/a.ts");
    // the empty column of before stays for a new file, one cell a line
    await expect(source.locator("[data-blame]")).toHaveCount(said ? 0 : 2);
    await expect(page.getByRole("alert")).toHaveCount(said ? 1 : 0);
    if (said) await expect(page.getByRole("alert")).toHaveText(said);
  });

test("AC18 Changes: a rejection stands in place of the list and the diff, the branch bar stays; a good poll clears it", async ({ page }) => {
  await boot(page, CHANGED);
  await openChanges(page);
  const file = page.getByRole("button", { name: "src/a.ts", exact: true });
  await file.click();
  await expect(page.getByText("added line")).toBeVisible();
  await setFake(page, { gitRejects: { "worktree_changes /r/app": PROGRAM } });
  await expect(page.getByRole("alert").filter({ hasText: PROGRAM })).toBeVisible({ timeout: 10_000 });
  await expect(file).toHaveCount(0);
  await expect(page.getByText("added line")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Branch hiện tại/ })).toBeVisible();
  await setFake(page, { gitRejects: {} });
  await expect(file).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("alert").filter({ hasText: PROGRAM })).toHaveCount(0);
});

test("AC18 Changes: any other rejection of the list is shown the same way, never as an unchanged tree", async ({ page }) => {
  const other = "fatal: index file corrupt";
  await boot(page, { gitRejects: { "worktree_changes /r/app": other } });
  await openChanges(page);
  await expect(page.getByRole("alert").filter({ hasText: other })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/Không có thay đổi/)).toHaveCount(0);
  await setFake(page, { gitRejects: {}, ...CHANGED });
  await expect(page.getByRole("button", { name: "src/a.ts", exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("alert").filter({ hasText: other })).toHaveCount(0);
});

test("AC18 Changes: a rejected diff says so in its own place; the list and the branch numbers go on", async ({ page }) => {
  await boot(page, { ...CHANGED, gitRejects: { "file_diff /r/app": PROGRAM } });
  await openChanges(page);
  await page.getByRole("button", { name: "src/a.ts", exact: true }).click();
  const said = page.getByRole("alert").filter({ hasText: PROGRAM });
  await expect(said).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("changes-refused")).toHaveCount(0);
  await setFake(page, {
    changes: [...CHANGED.changes, { path: "src/b.ts", status: "M" }],
    branches: { current: "main", local: ["main"], merging: false, upstream: "origin/main", ahead: 7, behind: 9 },
  });
  await expect(page.getByRole("button", { name: "src/b.ts", exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Sync: 9 cần kéo về, 7 cần đẩy lên" })).toBeVisible();
  await expect(said).toBeVisible();
  await setFake(page, { gitRejects: {} });
  await expect(page.getByText("added line")).toBeVisible({ timeout: 10_000 });
  await expect(said).toHaveCount(0);
});

test("AC18 Changes: a diff open, the folder becomes refused, then Sources shows the file and nothing stays loading", async ({ page }) => {
  await boot(page, { ...CHANGED, sources: { "src/a.ts": "const inTheFile = 1;" } });
  await openChanges(page);
  await page.getByRole("button", { name: "src/a.ts", exact: true }).click();
  await expect(page.getByText("added line")).toBeVisible();
  await setFake(page, { gitRejects: { "worktree_changes /r/app": PROGRAM } });
  await expect(page.getByTestId("changes-refused")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Sources", exact: true }).click();
  await expect(page.getByLabel("Source src/a.ts")).toContainText("inTheFile");
  await expect(page.getByText("Đang tải…")).toHaveCount(0);
});

test("AC18 Changes: a merge view hides while the list is not read, and comes back with the same pick", async ({ page }) => {
  await boot(page, {
    changes: [{ path: "src/a.ts", status: "U", staged: false, unstaged: true }],
    sources: { "src/a.ts": "<<<<<<< HEAD\ntimeout = 30\n=======\ntimeout = 60\n>>>>>>> feature\n" },
    branches: { current: "main", local: ["main", "feature"], merging: true, upstream: "origin/main", ahead: 0, behind: 0 },
  });
  await openChanges(page);
  await page.getByRole("region", { name: "Conflict" }).getByRole("button", { name: "src/a.ts" }).click();
  const merge = page.getByRole("region", { name: "Merge src/a.ts" });
  await merge.getByRole("button", { name: "Lấy của họ" }).click();
  const result = merge.getByLabel("Kết quả đoạn 1");
  await expect(result).toHaveValue(/timeout = 60/);
  await setFake(page, { gitRejects: { "worktree_changes /r/app": PROGRAM } });
  await expect(page.getByTestId("changes-refused")).toContainText(PROGRAM, { timeout: 10_000 });
  await expect(page.getByLabel("Merge src/a.ts")).toBeHidden();
  await setFake(page, { gitRejects: {} });
  await expect(merge).toBeVisible({ timeout: 10_000 });
  await expect(result).toHaveValue(/timeout = 60/);
  await expect(page.getByTestId("changes-refused")).toHaveCount(0);
});

test("AC18 Changes, no fetch: the branch bar says the sentence alone, not a failed fetch; a real failure after it says so", async ({ page }) => {
  await boot(page, { worktreeStatus: { "/r/app": { ...CLEAN, noFetch: NO_FETCH } } });
  await openChanges(page);
  const skipped = page.getByRole("img", { name: NO_FETCH, exact: true });
  await expect(skipped).toBeVisible({ timeout: 10_000 });
  await expect(skipped.locator("svg.lucide-cloud-off")).toBeVisible();
  // the background fetch was refused by now
  await expect.poll(async () => (await callsTo(page, "git_fetch")).length).toBeGreaterThan(0);
  await expect(page.getByLabel(/Fetch lỗi/)).toHaveCount(0);
  await page.getByRole("button", { name: "Thao tác đồng bộ khác" }).click();
  await page.getByRole("menuitem", { name: "Fetch", exact: true }).click();
  await expect(page.getByText("Đã fetch.")).toBeVisible();
  expect((await callsTo(page, "git_fetch")).at(-1)!.args.auto).toBe(false);
  await setFake(page, { worktreeStatus: { "/r/app": CLEAN }, fetchError: "fatal: unable to access the remote" });
  await expect(page.getByRole("img", { name: "Fetch lỗi: fatal: unable to access the remote", exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(skipped).toHaveCount(0);
});

// ---- the new-workspace dialog

for (const [when, fake, perFetch] of [
  ["fails: the list stays, with no second listing", { fetchError: "fatal: unable to access the remote" }, 1],
  ["works: the branches are listed again", {}, 2],
] as const) {
  test(`AC26 new workspace: the dialog's own fetch ${when}`, async ({ page }) => {
    await boot(page, { ...fake, remoteBranches: ["origin/main", "origin/dev"] });
    await row(page, "app").click();
    await page.keyboard.press(`${mod}+n`);
    const dialog = page.getByRole("dialog", { name: "Workspace mới" });
    const fetches = async () => (await callsTo(page, "git_fetch")).filter((c) => c.args.path === "/r/app" && c.args.auto === true).length;
    await expect.poll(fetches).toBeGreaterThan(0);
    await dialog.getByRole("combobox", { name: /Bắt đầu từ/ }).click();
    await expect(page.getByRole("option")).toHaveText([/origin\/main/, /origin\/dev/]);
    // the dev build may run the dialog's effect twice, so the two are counted against each other
    const listings = (await callsTo(page, "git_remote_branches")).filter((c) => c.args.path === "/r/app").length;
    expect(listings).toBe(perFetch * (await fetches()));
  });
}

test("AC26 a branch renamed with the button says it was pressed", async ({ page }) => {
  await boot(page, { branches: { current: "side", local: ["main", "side"], merging: false } });
  await openChanges(page);
  await page.getByRole("button", { name: /^Branch hiện tại/ }).click();
  await page.getByRole("menuitem", { name: "Đổi tên branch…" }).click();
  const dialog = page.getByRole("dialog", { name: "Đổi tên branch" });
  await dialog.getByLabel("Tên mới").fill("renamed");
  await dialog.getByRole("button", { name: "Đổi tên", exact: true }).click();
  await expect
    .poll(async () => (await callsTo(page, "branch_rename")).map((c) => c.args))
    .toEqual([{ path: "/r/app", from: "side", to: "renamed", auto: false }]);
});

// ---- Agents

test("AC19 Agents: an idle tab in an unread folder waits for review, never done, with the chip; a good poll clears it", async ({ page }) => {
  await boot(page, { agents: IDLE, worktreeStatus: { "/r/app": unread(PROGRAM) } });
  const column = await board(page);
  await expect(column("Chờ review").getByTestId("agent-card")).toHaveCount(1, { timeout: 10_000 });
  await expect(column("Chờ review").getByRole("button", { name: "chưa đọc được thay đổi" })).toBeVisible();
  await expect(column("Xong").getByTestId("agent-card")).toHaveCount(0);
  await page.getByRole("group", { name: "Cách xem" }).getByRole("button", { name: "Danh sách" }).click();
  await expect(page.locator("main").getByRole("button", { name: "chưa đọc được thay đổi" })).toBeVisible();
  await page.getByRole("group", { name: "Cách xem" }).getByRole("button", { name: "Board" }).click();
  await setFake(page, { worktreeStatus: { "/r/app": CLEAN } });
  await expect(column("Xong").getByTestId("agent-card")).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByText("chưa đọc được thay đổi")).toHaveCount(0);
});

test("AC19 Agents: the chip says the true count of commits not pushed beside it, never 0 files", async ({ page }) => {
  await boot(page, { agents: IDLE, worktreeStatus: { "/r/app": unread(PROGRAM, 1, 0) } });
  const column = await board(page);
  await expect(column("Chờ review").getByRole("button", { name: "chưa đọc được thay đổi · 1 commit chưa push" })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("main")).not.toContainText("0 file");
});

test("AC19 Agents: a tab of a repo whose worktrees are not listed is not done either", async ({ page }) => {
  await boot(page, { agents: IDLE, gitRejects: { "worktree_list /r/app": MACHINE } });
  const column = await board(page);
  await expect(column("Chờ review").getByTestId("agent-card")).toHaveCount(1, { timeout: 10_000 });
  await expect(column("Xong").getByTestId("agent-card")).toHaveCount(0);
});

// ---- adding and removing

test("AC18 adding a repo: the sentence is the error and the repo is not added", async ({ page }) => {
  await boot(page, { pickFolder: "/r/other", gitRejects: { "repo_root /r/other": MACHINE } });
  await aside(page).getByRole("button", { name: "Repo", exact: true }).click();
  await expect(page.getByText(MACHINE)).toBeVisible();
  await expect(page.getByText(/Không phải git repo/)).toHaveCount(0);
  expect(await callsTo(page, "add_recent_repo")).toEqual([]);
  await setFake(page, { gitRejects: {} });
  await aside(page).getByRole("button", { name: "Repo", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "add_recent_repo")).map((c) => c.args.path)).toEqual(["/r/other"]);
});

test("AC18 an unread worktree is never removed as a clean one: the sentence, no question, nothing removed", async ({ page }) => {
  await boot(page, { worktreeStatus: { "/w/app/t1": unread(MACHINE) }, gitRejects: { "worktree_check /w/app/t1": MACHINE } });
  await expect(sentence(page, MACHINE)).toBeVisible({ timeout: 10_000 });
  await row(page, "t1").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Xóa worktree (giữ branch)" }).click();
  // the sidebar's line, and now the error
  await expect(page.getByText(MACHINE)).toHaveCount(2);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  expect(await callsTo(page, "worktree_remove")).toEqual([]);
  await expect(row(page, "t1")).toBeVisible();
});

const STASH = /Thay đổi chưa commit[^.]* được cất vào git stash/;
const SUBMODULE = "Worktree này có submodule.";

/** A tab open in t1, then "remove" on its row; the question that comes. */
async function askRemove(page: Page, fake: Fake) {
  await boot(page, fake);
  await row(page, "t1").click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(2);
  await row(page, "t1").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Xóa worktree (giữ branch)" }).click();
  const ask = page.locator("[data-confirm]");
  await expect(ask).toContainText("/w/app/t1");
  return ask;
}
const removed = async (page: Page) => (await callsTo(page, "worktree_remove")).map((c) => [c.args.path, c.args.force]);

test("AC18 removing a worktree with a submodule, otherwise clean: the warning and no stash sentence; cancel keeps it all", async ({ page }) => {
  const ask = await askRemove(page, { submodules: true });
  await expect(ask).toContainText(SUBMODULE);
  await expect(ask).not.toContainText(STASH);
  await ask.getByRole("button", { name: "Hủy" }).click();
  await expect(ask).toHaveCount(0);
  expect(await callsTo(page, "pty_kill")).toEqual([]);
  expect(await removed(page)).toEqual([]);
});

test("AC18 removing a worktree with a submodule, confirmed: forced, after its tab is closed", async ({ page }) => {
  const ask = await askRemove(page, { submodules: true });
  await ask.getByRole("button", { name: "Xóa", exact: true }).click();
  await expect.poll(() => removed(page)).toEqual([["/w/app/t1", true]]);
  const order = (await page.evaluate(() => (window as any).__fake.calls.map((c: any) => c.cmd))) as string[];
  expect(order.indexOf("pty_kill")).toBeGreaterThan(-1);
  expect(order.indexOf("pty_kill")).toBeLessThan(order.indexOf("worktree_remove"));
});

test("AC18 removing a worktree with a submodule and edits: the stash sentence says it is for what is outside", async ({ page }) => {
  const ask = await askRemove(page, { submodules: true, dirty: true });
  await expect(ask).toContainText(SUBMODULE);
  await expect(ask).toContainText("Thay đổi chưa commit ngoài submodule được cất vào git stash.");
});

for (const [kind, dirty] of [
  ["clean", false],
  ["with edits", true],
] as const) {
  test(`AC18 removing a worktree, ${kind}, no submodule said: the question as before`, async ({ page }) => {
    const ask = await askRemove(page, { dirty });
    await expect(ask).not.toContainText("submodule");
    if (dirty) await expect(ask).toContainText("Thay đổi chưa commit được cất vào git stash.");
    else await expect(ask).not.toContainText(STASH);
    await ask.getByRole("button", { name: "Xóa", exact: true }).click();
    await expect.poll(() => removed(page)).toEqual([["/w/app/t1", dirty]]);
  });
}

// ---- text from outside, and English

test("AC18 a sentence with markup in it is drawn as text in every place", async ({ page }) => {
  const evil = '<img src=x onerror="window.__x=1"><script>window.__x=2</script> **b** [l](javascript:window.__x=3)';
  await boot(page, {
    pickFolder: "/r/other",
    worktreeStatus: { "/r/app": { ...CLEAN, noFetch: `n ${evil}` }, "/w/app/t1": unread(`s ${evil}`) },
    gitRejects: { "worktree_changes /r/app": `c ${evil}`, "repo_root /r/other": `r ${evil}` },
  });
  await expect(sentence(page, `s ${evil}`)).toBeVisible({ timeout: 10_000 });
  await expect(aside(page).getByLabel(`n ${evil}`, { exact: true })).toBeVisible();
  await openChanges(page);
  await expect(page.getByRole("alert").filter({ hasText: `c ${evil}` })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("img", { name: `n ${evil}`, exact: true })).toBeVisible();
  await aside(page).getByRole("button", { name: "Repo", exact: true }).click();
  await expect(page.getByText(`r ${evil}`)).toBeVisible();
  await setFake(page, { gitRejects: { "worktree_list /r/app": `l ${evil}` } });
  await focus(page);
  await expect(sentence(page, `l ${evil}`)).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  await expect(page.locator('img[src="x"], a[href^="javascript:"]')).toHaveCount(0);
});

const VIETNAMESE = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i;
/** The text of a part of the page and of its labels and titles. */
const words = (l: Locator) =>
  l.evaluate((root) =>
    [
      (root as HTMLElement).innerText,
      ...[...root.querySelectorAll("[title], [aria-label]")].flatMap((e) => [e.getAttribute("title"), e.getAttribute("aria-label")]),
    ].join("\n"),
  );

test("AC19 in English the page's own words around these sentences are English", async ({ page }) => {
  await boot(
    page,
    {
      agents: IDLE,
      worktreeStatus: { "/r/app": { ...unread(EN_PROGRAM, 1, 0), noFetch: EN_NO_FETCH } },
      gitRejects: { "worktree_changes /r/app": EN_PROGRAM },
    },
    { "iketerm.lang": "en" },
  );
  await expect(sentence(page, EN_PROGRAM)).toBeVisible({ timeout: 10_000 });
  await expect(aside(page).getByRole("img", { name: `${EN_PROGRAM} ${EN_NO_FETCH}`, exact: true })).toBeVisible();
  expect((await words(aside(page))).split("\n").filter((l) => VIETNAMESE.test(l))).toEqual([]);
  await openChanges(page);
  await expect(page.getByRole("alert").filter({ hasText: EN_PROGRAM })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("img", { name: EN_NO_FETCH, exact: true })).toBeVisible();
  await expect(page.getByLabel(t("Fetch lỗi: {error}", { error: EN_NO_FETCH }))).toHaveCount(0);
  const column = await board(page, "en");
  await expect(column("Chờ review").getByRole("button", { name: "changes not read · 1 unpushed commit" })).toBeVisible({ timeout: 10_000 });
  expect((await words(page.locator("main"))).split("\n").filter((l) => VIETNAMESE.test(l))).toEqual([]);
});

// ---- a folder git did not answer for in time: a refresh by hand (`git_refresh`, no time limit)

// a sentence made up for the test
const LATE = "git did not answer for this folder in time, a sentence made up for the test";
const late = () => ({ ...unread(LATE), late: true as const });
const refreshButton = (page: Page, name: string) => page.getByRole("button", { name: `Làm mới ${name}`, exact: true });
const sidebarRefresh = (page: Page, name: string) => aside(page).getByRole("button", { name: `Làm mới ${name}`, exact: true });
const refreshes = async (page: Page) => (await callsTo(page, "git_refresh")).map((c) => c.args);
const LATE_T1 = { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": late() } };

test("Refresh by hand, a worktree's row: one call while it runs, off and turning, and a window that comes back starts no second one", async ({ page }) => {
  await boot(page, { ...LATE_T1, hostFault: { local: { git_refresh: { never: true } } } } as never);
  const button = sidebarRefresh(page, "t1");
  await expect(button).toBeEnabled({ timeout: 10_000 });
  await expect(sidebarRefresh(page, "app")).toHaveCount(0);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toBeDisabled();
  await expect(button.locator("svg")).toHaveClass(/animate-spin/);
  // off, and the keyboard is still on it
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await button.click({ force: true });
  await focus(page);
  await expect(button).toBeDisabled();
  expect(await refreshes(page)).toEqual([{ path: "/w/app/t1" }]);
  await expect(sentence(page, LATE)).toBeVisible();
});

test("Refresh by hand that runs: the button stays with the sentence though a status read no longer calls the folder late", async ({ page }) => {
  await boot(page, { ...LATE_T1, hostFault: { local: { git_refresh: { never: true } } } } as never);
  await sidebarRefresh(page, "t1").click();
  await setFake(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": unread(PROGRAM) } });
  await expect(sentence(page, PROGRAM)).toBeVisible({ timeout: 10_000 });
  await expect(sidebarRefresh(page, "t1")).toBeDisabled();
});

test("Refresh by hand that works: the status and the list are read again at once, and the sentence goes", async ({ page }) => {
  await page.clock.install();
  await boot(page, LATE_T1, { "iketerm.primarySync": "off" });
  await expect(sentence(page, LATE)).toBeVisible({ timeout: 10_000 });
  // no timer runs from here, so no poll: what is read after the press is read because of it
  await page.clock.pauseAt(Date.now() + 60_000);
  await setFake(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": counts(2, 1, 0) } });
  const lists = (await callsTo(page, "worktree_list")).length;
  await sidebarRefresh(page, "t1").click();
  await expect(sentence(page, LATE)).toHaveCount(0);
  await expect(sidebarRefresh(page, "t1")).toHaveCount(0);
  await expect(line(page, "t1")).toContainText("±2 ↑1");
  expect((await callsTo(page, "worktree_list")).length).toBeGreaterThan(lists);
});

test("Refresh by hand that is refused: the refusal stands in the place of the sentence, until the folder is no longer late", async ({ page }) => {
  const NO = "a refresh refused, a sentence made up for the test";
  await boot(page, { ...LATE_T1, gitRejects: { "git_refresh /w/app/t1": NO } });
  await sidebarRefresh(page, "t1").click();
  await expect(sentence(page, NO)).toBeVisible();
  await expect(sentence(page, LATE)).toHaveCount(0);
  await expect(sidebarRefresh(page, "t1")).toBeEnabled();
  await setFake(page, { worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": unread(PROGRAM) } });
  await expect(sentence(page, PROGRAM)).toBeVisible({ timeout: 10_000 });
  await expect(sentence(page, NO)).toHaveCount(0);
  await expect(sidebarRefresh(page, "t1")).toHaveCount(0);
});

test("Refresh by hand of a folder the host is already refreshing: shown as running, no error; pressable again after the window comes back", async ({
  page,
}) => {
  await boot(page, { ...LATE_T1, refreshRunning: true });
  const button = sidebarRefresh(page, "t1");
  await button.click();
  await expect(button).toBeDisabled();
  await expect(sentence(page, LATE)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await focus(page);
  await expect(button).toBeEnabled();
  expect(await refreshes(page)).toHaveLength(1);
});

test("Refresh by hand, a repo never listed: its own row offers it", async ({ page }) => {
  await page.clock.install();
  await boot(page, { worktreeStatus: { "/r/app": late() }, gitRejects: { "worktree_list /r/app": LATE } });
  const repo = aside(page).getByTestId("repo-refused");
  await expect(repo).toContainText(LATE, { timeout: 10_000 });
  await expect(sidebarRefresh(page, "app")).toBeEnabled();
  // no timer runs from here: neither a poll nor the retry of the list reads anything, only the press
  await page.clock.pauseAt(Date.now() + 60_000);
  await setFake(page, { gitRejects: {}, worktreeStatus: { "/r/app": CLEAN, "/w/app/t1": CLEAN } });
  await sidebarRefresh(page, "app").click();
  await expect(repo).toHaveCount(0, { timeout: 10_000 });
  await expect(row(page, "t1")).toBeVisible();
  expect(await refreshes(page)).toEqual([{ path: "/r/app" }]);
});

test("A repo taken off the sidebar is no longer asked for its status, though its list was refused", async ({ page }) => {
  await boot(page, { recent: ["/r/app", "/r/other"], gitRejects: { "worktree_list /r/other": LATE } });
  const asked = async () => ((await callsTo(page, "worktree_status")).at(-1)?.args.paths ?? []) as string[];
  await expect.poll(asked).toContain("/r/other");
  await row(page, "other").hover();
  await aside(page).getByRole("button", { name: "Tùy chọn repo other" }).click();
  await page.getByRole("menuitem", { name: "Gỡ khỏi sidebar" }).click();
  await expect(row(page, "other")).toHaveCount(0);
  await expect.poll(asked).not.toContain("/r/other");
});

test("The worktrees a removed repo had listed are no longer asked for their status or their size", async ({ page }) => {
  await boot(page, {
    recent: ["/r/app", "/r/other"],
    worktreesOf: {
      "/r/other": [
        { path: "/r/other", head: "a1b2c3d", branch: "main", isMain: true, prunable: false },
        { path: "/w/other/t9", head: "a1b2c3d", branch: "t9", isMain: false, prunable: false },
      ],
    },
  });
  const asked = async (cmd: string) => (await callsTo(page, cmd)).map((c) => c.args.paths as string[]);
  const last = async (cmd: string) => (await asked(cmd)).at(-1);
  await expect.poll(() => last("worktree_status")).toContain("/w/other/t9");
  await expect.poll(() => last("worktree_disk")).toContain("/w/other/t9");
  await aside(page).getByRole("button", { name: "other", exact: true }).hover();
  await aside(page).getByRole("button", { name: "Tùy chọn repo other" }).click();
  await page.getByRole("menuitem", { name: "Gỡ khỏi sidebar" }).click();
  await expect.poll(() => last("worktree_status")).not.toContain("/w/other/t9");
  await expect.poll(() => last("worktree_disk")).not.toContain("/w/other/t9");
  // the next turns of the poll, and the focus that lists the repos again
  const from = (await asked("worktree_status")).length;
  await focus(page);
  await expect.poll(async () => (await asked("worktree_status")).length, { timeout: 15_000 }).toBeGreaterThan(from + 1);
  expect((await asked("worktree_status")).slice(from).flat()).not.toContain("/w/other/t9");
  expect((await last("worktree_disk"))!).not.toContain("/w/other/t9");
});

test("Refresh by hand in Changes: once at the top, shared with the sidebar, and the list and the open file are read again", async ({ page }) => {
  await page.clock.install();
  const fake = {
    ...CHANGED,
    sources: { "src/a.ts": "new line\n" },
    worktreeStatus: { "/r/app": late() },
    gitRejects: { "worktree_changes /r/app": LATE, "file_diff /r/app": LATE },
  };
  await boot(page, fake, { "iketerm.primarySync": "off" });
  await openChanges(page);
  const top = page.getByTestId("changes-refused");
  await expect(top).toContainText(LATE, { timeout: 10_000 });
  await expect(top.getByRole("button", { name: "Làm mới app" })).toBeEnabled();
  await page.getByRole("button", { name: "Sources" }).click();
  await page.getByRole("button", { name: "src", exact: true }).click();
  await page.getByRole("button", { name: "a.ts", exact: true }).click();
  await expect(page.getByLabel("Source src/a.ts")).toContainText("new line");
  // the panel's one, the repo's row has none here (it was listed), the primary worktree's row has one
  await expect(refreshButton(page, "app")).toHaveCount(2);
  await page.clock.pauseAt(Date.now() + 60_000);
  await setFake(page, { gitRejects: {}, worktreeStatus: { "/r/app": CLEAN }, sources: { "src/a.ts": "read again\n" } });
  await top.getByRole("button", { name: "Làm mới app" }).click();
  await expect(top).toHaveCount(0);
  await expect(page.getByLabel("Source src/a.ts")).toContainText("read again");
  await expect(refreshButton(page, "app")).toHaveCount(0);
  expect(await refreshes(page)).toEqual([{ path: "/r/app" }]);
});

test("Refresh by hand: a press in the sidebar is seen in Changes, and a refusal is said in both", async ({ page }) => {
  const NO = "a refresh refused, a sentence made up for the test";
  const fake = {
    ...CHANGED,
    worktreeStatus: { "/r/app": late() },
    gitRejects: { "worktree_changes /r/app": LATE, "git_refresh /r/app": NO },
    hostFault: { local: { git_refresh: { delayMs: 1500 } } },
  };
  await boot(page, fake as never);
  await openChanges(page);
  const top = page.getByTestId("changes-refused");
  await sidebarRefresh(page, "app").click();
  await expect(top.getByRole("button", { name: "Làm mới app" })).toBeDisabled();
  await expect(top).toContainText(NO);
  await expect(top).not.toContainText(LATE);
  await expect(sentence(page, NO)).toBeVisible();
  expect(await refreshes(page)).toHaveLength(1);
});

test("Refresh by hand in English", async ({ page }) => {
  await boot(page, LATE_T1, { "iketerm.lang": "en" });
  await expect(aside(page).getByRole("button", { name: "Refresh t1", exact: true })).toBeVisible({ timeout: 10_000 });
});

test("A refusal that is not about time has no refresh button", async ({ page }) => {
  await boot(page, { ...CHANGED, worktreeStatus: { "/r/app": unread(PROGRAM) }, gitRejects: { "worktree_changes /r/app": PROGRAM } });
  await openChanges(page);
  await expect(page.getByTestId("changes-refused")).toContainText(PROGRAM, { timeout: 10_000 });
  await expect(sentence(page, PROGRAM)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Làm mới (app|t1)$/ })).toHaveCount(0);
});
