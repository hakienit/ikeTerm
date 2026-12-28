import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { setFake, type Fake } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. More frames of the Source Control module (docs/design/manifest.js): branches, remotes, merge, stash, history,
 * blame, compare, rebase and tags. Mock data only; a frame is saved only when the control of every flow it is for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-source-control-more --workers=1 --timeout=25000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const mod = isMacRun ? "Meta" : "Control";
const H = (c: string) => c.repeat(40);
const panelOf = (page: Page) => page.getByRole("complementary", { name: t("Panel thay đổi") });
const branchButton = (page: Page) => page.getByRole("button", { name: /^Current branch/ });
const confirmDialog = (page: Page) => page.locator("[data-confirm]");
const settle = (page: Page) => page.waitForTimeout(350);

/** The Changes panel of the repo "app", on a branch `main` with the branches `main`, `t1`, `feature`. */
async function open(page: Page, fake: Fake = {}, branches: any = {}) {
  await bootApp(page, {
    changes: [
      { path: "src/app.ts", status: "M", staged: false, unstaged: true },
      { path: "src/lib.ts", status: "M", staged: true },
    ],
    ...fake,
  } as any);
  await setFake(page, {
    branches: { current: "main", local: ["main", "t1", "feature"], merging: false, rebasing: false, upstream: "origin/main", ahead: 0, behind: 0, ...branches },
  } as any);
  await page.locator("aside").getByRole("button", { name: "app", exact: true }).click();
  await page.keyboard.press(`${mod}+Shift+g`);
  await expect(panelOf(page)).toBeVisible();
  return panelOf(page);
}

// A4: discard one file
test("source-control.discard-confirm", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: t("Bỏ thay đổi {file}", { file: "src/app.ts" }) }).click();
  await expect(confirmDialog(page)).toContainText(t("Không hoàn tác được."));
  await settle(page);
  await saveFrame(page, "source-control.discard-confirm", { A4: confirmDialog(page).getByText(t("Không hoàn tác được.")) });
});

// B4: force push
test("source-control.sync-menu", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: t("Thao tác đồng bộ khác") }).click();
  const force = page.getByRole("menuitem", { name: /--force-with-lease/ });
  await expect(force).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.sync-menu", { B4: force });
});

test("source-control.push-force-confirm", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: t("Thao tác đồng bộ khác") }).click();
  await page.getByRole("menuitem", { name: /--force-with-lease/ }).click();
  await expect(confirmDialog(page)).toContainText("--force-with-lease");
  await settle(page);
  await saveFrame(page, "source-control.push-force-confirm", { B4: confirmDialog(page).getByText(/--force-with-lease/) });
});

// C: local branches, H1: compare entry
test("source-control.branch-menu", async ({ page }) => {
  await open(page);
  await branchButton(page).click();
  await expect(page.getByRole("menuitem", { name: "feature" })).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.branch-menu", {
    C1: page.getByRole("menuitem", { name: "feature" }),
    C2: page.getByRole("menuitem", { name: t("Tạo branch…") }),
    C3: page.getByRole("menuitem", { name: t("Đổi tên branch…") }),
    C5: page.getByRole("menuitem", { name: t("Xoá branch") }),
    H1: page.getByRole("menuitem", { name: t("So sánh với…") }),
  });
});

test("source-control.merge-menu", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: t("Merge vào {branch}", { branch: "main" }) }).click();
  const item = page.getByRole("menuitem", { name: "feature" });
  await expect(item).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.merge-menu", { C4: item });
});

test("source-control.branch-create", async ({ page }) => {
  await open(page);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Tạo branch…") }).click();
  const dialog = page.getByRole("dialog", { name: t("Tạo branch") });
  await dialog.getByLabel(t("Tên branch")).fill("feat/csv");
  await settle(page);
  await saveFrame(page, "source-control.branch-create", {
    C2: dialog.getByLabel(t("Tên branch")),
    C1: dialog.getByRole("checkbox", { name: t("Chuyển sang branch mới") }),
  });
});

test("source-control.branch-rename", async ({ page }) => {
  await open(page);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Đổi tên branch…") }).click();
  const dialog = page.getByRole("dialog", { name: t("Đổi tên branch") });
  await expect(dialog).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.branch-rename", { C3: dialog });
});

test("source-control.branch-delete-confirm", async ({ page }) => {
  await open(page, { unmerged: { t1: 3 } } as any);
  await setFake(page, { unmerged: { t1: 3 } } as any);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Xoá branch") }).click();
  await page.getByRole("menu").last().getByRole("menuitem", { name: "t1" }).click();
  await expect(confirmDialog(page)).toContainText("3");
  await settle(page);
  await saveFrame(page, "source-control.branch-delete-confirm", { C5: confirmDialog(page).getByText(/3 commit/) });
});

test("source-control.switch-stash-confirm", async ({ page }) => {
  await open(page, {
    switchBlocked:
      "error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/app.ts\nPlease commit your changes or stash them before you switch branches.",
  } as any);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: "feature" }).click();
  const ask = confirmDialog(page).getByText(/Stash them, then switch\?/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.switch-stash-confirm", { C1: ask });
});

// D: remote branches
test("source-control.remote-branches", async ({ page }) => {
  await open(page, { remoteBranches: ["origin/main", "origin/feat"] } as any);
  await setFake(page, { remoteBranches: ["origin/main", "origin/feat"] } as any);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Branch remote") }).click();
  const rows = page
    .getByRole("menu")
    .last()
    .getByRole("menuitem", { name: /origin\/feat/ });
  await expect(rows).toHaveCount(2);
  await settle(page);
  await saveFrame(page, "source-control.remote-branches", { D1: rows.first(), D2: rows.last() });
});

test("source-control.remote-delete-confirm", async ({ page }) => {
  await open(page);
  await setFake(page, { remoteBranches: ["origin/main", "origin/feat"] } as any);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Branch remote") }).click();
  await page
    .getByRole("menu")
    .last()
    .getByRole("menuitem", { name: /origin\/feat/ })
    .last()
    .click();
  await expect(confirmDialog(page)).toContainText("origin/feat");
  await settle(page);
  await saveFrame(page, "source-control.remote-delete-confirm", { D2: confirmDialog(page).getByText(/origin\/feat/) });
});

// E: merge and conflicts
const conflicted = {
  agents: { 4000: { status: "idle", sessionId: "s1", name: null } },
  changes: [
    { path: "src/a.ts", status: "U", staged: false, unstaged: true },
    { path: "src/b.ts", status: "U", staged: false, unstaged: true },
    { path: "README.md", status: "M", staged: false, unstaged: true },
  ],
} as any;

test("source-control.conflicts", async ({ page }) => {
  const panel = await open(page, conflicted, { merging: true });
  const group = panel.getByRole("region", { name: t("Conflict") });
  await expect(group.locator(":scope > ul > li")).toHaveCount(2);
  await settle(page);
  await saveFrame(page, "source-control.conflicts", {
    E1: group
      .getByRole("listitem")
      .filter({ hasText: "src/a.ts" })
      .getByRole("button", { name: t("Của mình") }),
    E2: group.getByRole("button", { name: "src/a.ts" }),
    E5: panel.getByRole("status", { name: t("Đang merge") }).getByRole("button", { name: t("Hủy merge") }),
    E6: group.getByRole("button", { name: t("Nhờ Claude gỡ") }),
  });
});

test("source-control.merge-ready", async ({ page }) => {
  const panel = await open(page, conflicted, { merging: true });
  const group = panel.getByRole("region", { name: t("Conflict") });
  await group
    .getByRole("listitem")
    .filter({ hasText: "src/a.ts" })
    .getByRole("button", { name: t("Của mình") })
    .click();
  await expect(group.locator(":scope > ul > li")).toHaveCount(1, { timeout: 8000 });
  await group
    .getByRole("listitem")
    .filter({ hasText: "src/b.ts" })
    .getByRole("button", { name: t("Của họ") })
    .click();
  await expect(group).toHaveCount(0, { timeout: 8000 });
  const finish = panel.getByRole("button", { name: t("Hoàn tất merge") });
  await expect(finish).toBeEnabled();
  await settle(page);
  await saveFrame(page, "source-control.merge-ready", { E4: finish });
});

test("source-control.merge-abort-confirm", async ({ page }) => {
  const panel = await open(page, conflicted, { merging: true });
  await panel
    .getByRole("status", { name: t("Đang merge") })
    .getByRole("button", { name: t("Hủy merge") })
    .click();
  const ask = confirmDialog(page).getByText(/Edits made during the merge are lost/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.merge-abort-confirm", { E5: ask });
});

test("source-control.merge-view", async ({ page }) => {
  const text = [
    "const a = 1;",
    "<<<<<<< HEAD",
    "timeout = 30",
    "=======",
    "timeout = 60",
    ">>>>>>> feature",
    "mid",
    "<<<<<<< HEAD",
    "x = 1",
    "=======",
    "x = 2",
    ">>>>>>> feature",
    "end",
    "",
  ].join("\n");
  const panel = await open(page, { changes: [{ path: "src/a.ts", status: "U", staged: false, unstaged: true }], sources: { "src/a.ts": text } } as any, {
    merging: true,
  });
  await panel
    .getByRole("region", { name: t("Conflict") })
    .getByRole("button", { name: "src/a.ts" })
    .click();
  const merge = panel.getByRole("region", { name: t("Merge {file}", { file: "src/a.ts" }) });
  await expect(merge).toBeVisible();
  const part = (n: number) => merge.getByRole("group", { name: t("Đoạn conflict {n}", { n }) });
  await part(1)
    .getByRole("button", { name: t("Lấy của họ") })
    .click();
  await part(2)
    .getByRole("button", { name: t("Lấy cả hai") })
    .click();
  await expect(merge).toContainText(t("Đã chọn hết"));
  await settle(page);
  await saveFrame(page, "source-control.merge-view", {
    E2: merge.getByRole("group", { name: t("Đoạn conflict {n}", { n: 1 }) }),
    E3: merge.getByRole("button", { name: t("Lưu và stage") }),
  });
});

// F: stash
const stash = (index: number, message: string, branch: string, hash: string, ago = 0) => ({ index, message, branch, hash, at: Date.now() - ago });
const stashes = [stash(0, "form login", "main", "h-new"), stash(1, "WIP on side: 3f2a old work", "side", "h-old", 26 * 3600_000)];
const stashFake = {
  stashes,
  stashFiles: { 1: [{ path: "src/Login.tsx", added: 12, removed: 3 }] },
  stashDiffs: { "1:src/Login.tsx": "@@ -1 +1 @@\n-old\n+new login" },
} as any;

async function openStash(page: Page) {
  const panel = await open(page, stashFake);
  const group = panel.getByRole("region", { name: t("Stash") });
  await expect(group.locator(":scope > ul > li")).toHaveCount(2, { timeout: 8000 });
  const old = group.locator(":scope > ul > li").filter({ hasText: "side" });
  await old.locator("[aria-expanded]").click();
  await expect(old).toContainText("+12");
  return { panel, group, old };
}

test("source-control.stash-list", async ({ page }) => {
  const { group, old } = await openStash(page);
  await settle(page);
  await saveFrame(page, "source-control.stash-list", {
    F2: old.getByRole("button", { name: "Apply" }),
    F3: old.getByRole("button", { name: "Pop" }),
    F4: group.getByRole("button", { name: t("Xoá stash {name}", { name: "form login" }) }),
    F5: old.getByRole("button", { name: "src/Login.tsx" }),
  });
});

test("source-control.stash-diff", async ({ page }) => {
  const { old } = await openStash(page);
  await old.getByRole("button", { name: "src/Login.tsx" }).click();
  const dialog = page.getByRole("dialog", { name: /src\/Login\.tsx/ });
  await expect(dialog).toContainText("+new login");
  await settle(page);
  await saveFrame(page, "source-control.stash-diff", { F5: dialog.getByText("+new login") });
});

test("source-control.stash-drop-confirm", async ({ page }) => {
  const { group } = await openStash(page);
  await group.getByRole("button", { name: t("Xoá stash {name}", { name: "form login" }) }).click();
  const ask = confirmDialog(page).getByText(/Delete stash form login/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.stash-drop-confirm", { F4: ask });
});

// G: history
const commits = Array.from({ length: 8 }, (_, i) => ({
  hash: H(i.toString(16)),
  parents: i === 7 ? [] : [H((i + 1).toString(16))],
  author: i % 2 ? "Bao" : "Ann",
  at: Date.now() - i * 3600_000,
  subject: i === 0 ? "fix login" : `change ${i}`,
  refs: i === 0 ? ["HEAD -> main", "origin/main"] : [],
}));
const detail = {
  [commits[0].hash]: {
    hash: commits[0].hash,
    parents: [commits[1].hash],
    author: "Ann",
    email: "ann@x",
    at: Date.now(),
    message: "fix login\n\nthe token was read twice",
    files: [{ path: "src/auth.ts", added: 3, removed: 1 }],
  },
} as any;
const historyFake = {
  agents: { 4000: { status: "idle", sessionId: "s1", name: null } },
  commits,
  commitDetails: detail,
  commitDiffs: { [`${commits[0].hash}:src/auth.ts`]: "@@ -1 +1 @@\n-old\n+read once" },
  tags: [{ name: "v1.0", hash: commits[1].hash, subject: "change 1" }],
} as any;

async function openHistory(page: Page, fake: Fake = {}) {
  const panel = await open(page, { ...historyFake, ...fake });
  await panel.getByRole("button", { name: "History", exact: true }).click();
  const list = panel.getByRole("list", { name: t("Lịch sử commit") });
  const head = list.getByRole("listitem", { name: "fix login" });
  await expect(head).toContainText("origin/main");
  return { panel, list, head };
}

test("source-control.history", async ({ page }) => {
  const { panel, head } = await openHistory(page);
  await expect(head.locator("svg circle")).toHaveCount(1);
  await settle(page);
  await saveFrame(page, "source-control.history", {
    G1: panel.getByRole("button", { name: t("Mọi nhánh") }),
    G2: panel.getByLabel(t("Tìm commit")),
  });
});

test("source-control.history-search", async ({ page }) => {
  const { panel, list } = await openHistory(page);
  await panel.getByLabel(t("Tìm commit")).fill("change 1");
  await expect(list.getByRole("listitem", { name: "change 1" })).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.history-search", { G2: panel.getByLabel(t("Tìm commit")) });
});

test("source-control.commit-detail", async ({ page }) => {
  const { panel, head } = await openHistory(page);
  await head.click();
  const view = panel.getByRole("region", { name: `Commit ${commits[0].hash.slice(0, 8)}` });
  await expect(view).toContainText("the token was read twice");
  await view.getByRole("button", { name: "src/auth.ts" }).click();
  await expect(view.getByLabel("Diff src/auth.ts")).toContainText("+read once");
  await settle(page);
  await saveFrame(page, "source-control.commit-detail", { G3: view.getByLabel("Diff src/auth.ts") });
});

test("source-control.commit-menu", async ({ page }) => {
  const { head } = await openHistory(page);
  await head.click({ button: "right" });
  const item = (name: string) => page.getByRole("menuitem", { name });
  await expect(item(t("Chép hash"))).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.commit-menu", {
    G4: item(t("Chép hash")),
    G5: item(t("Tạo branch từ commit này…")),
    G6: item(t("Nhờ Claude giải thích")),
    G7: item(t("Revert commit…")),
    J1: item(t("Tạo tag…")),
  });
});

test("source-control.revert-confirm", async ({ page }) => {
  const { head } = await openHistory(page);
  await head.click({ button: "right" });
  await page.getByRole("menuitem", { name: t("Revert commit…") }).click();
  const ask = confirmDialog(page).getByText(/fix login/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.revert-confirm", { G7: ask });
});

test("source-control.branch-from-commit", async ({ page }) => {
  const { head } = await openHistory(page);
  await head.click({ button: "right" });
  await page.getByRole("menuitem", { name: t("Tạo branch từ commit này…") }).click();
  const dialog = page.getByRole("dialog", { name: t("Tạo branch") });
  await expect(dialog.getByRole("combobox", { name: t("Từ branch") })).toContainText(commits[0].hash.slice(0, 8));
  await dialog.getByLabel(t("Tên branch")).fill("hotfix");
  await settle(page);
  await saveFrame(page, "source-control.branch-from-commit", { G5: dialog.getByRole("combobox", { name: t("Từ branch") }) });
});

test("source-control.tag-create", async ({ page }) => {
  const { head } = await openHistory(page);
  await head.click({ button: "right" });
  await page.getByRole("menuitem", { name: t("Tạo tag…") }).click();
  const dialog = page.getByRole("dialog", { name: t("Tạo tag") });
  await dialog.getByLabel(t("Tên tag")).fill("v1.1");
  await dialog.getByRole("checkbox", { name: /annotated/ }).check();
  await dialog.getByLabel(t("Ghi chú tag")).fill("second release");
  await settle(page);
  await saveFrame(page, "source-control.tag-create", { J1: dialog.getByLabel(t("Tên tag")) });
});

async function openTags(page: Page) {
  const { panel } = await openHistory(page);
  const tags = panel.getByRole("region", { name: "Tag" });
  await tags.getByRole("button", { name: /Tag/ }).first().click();
  await tags.getByRole("button", { name: t("Thao tác cho tag {name}", { name: "v1.0" }) }).click();
  return tags;
}

test("source-control.tag-menu", async ({ page }) => {
  await openTags(page);
  const push = page.getByRole("menuitem", { name: t("Push lên origin") });
  await expect(push).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.tag-menu", { J2: push, J3: page.getByRole("menuitem", { name: t("Xoá cả trên origin") }) });
});

test("source-control.tag-delete-confirm", async ({ page }) => {
  await openTags(page);
  await page.getByRole("menuitem", { name: t("Xoá cả trên origin") }).click();
  const ask = confirmDialog(page).getByText(/origin/);
  await expect(ask.first()).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.tag-delete-confirm", { J3: ask });
});

// G8, G9: blame and a file's history
async function openFile(page: Page) {
  const panel = await open(page, { sources: { "src/auth.ts": "one\ntwo\nthree\nfour\n" } } as any);
  await setFake(page, {
    blames: {
      "src/auth.ts": {
        lines: [H("a"), H("b"), H("b"), null],
        commits: {
          [H("a")]: { author: "Ann", at: Date.now() - 2 * 86400_000, subject: "first" },
          [H("b")]: { author: "Bao", at: Date.now() - 3600_000, subject: "fix login" },
        },
      },
    },
    fileCommits: { "src/auth.ts": [{ hash: H("b"), parents: [H("a")], author: "Bao", at: Date.now(), subject: "fix login", refs: [] }] },
    commitDetails: { [H("b")]: { hash: H("b"), parents: [H("a")], author: "Bao", email: "b@x", at: Date.now(), message: "fix login", files: [] } },
  } as any);
  await panel.getByRole("button", { name: t("Nguồn"), exact: true }).click();
  await panel.getByTitle("src", { exact: true }).click();
  await panel.getByTitle("src/auth.ts", { exact: true }).click();
  return panel;
}

test("source-control.blame", async ({ page }) => {
  const panel = await openFile(page);
  await panel.getByRole("button", { name: "Blame" }).click();
  const cells = panel.locator("[data-blame]");
  await expect(cells).toHaveCount(5);
  await expect(cells.first()).toContainText("Ann");
  await settle(page);
  await saveFrame(page, "source-control.blame", { G8: panel.locator("[data-blame]").filter({ hasText: "Bao" }) });
});

test("source-control.file-history", async ({ page }) => {
  const panel = await openFile(page);
  await panel.getByRole("button", { name: t("Lịch sử file") }).click();
  await expect(panel.getByRole("list", { name: t("Lịch sử commit") }).getByRole("listitem")).toHaveCount(1);
  await settle(page);
  await saveFrame(page, "source-control.file-history", { G9: panel.getByRole("button", { name: t("Bỏ lọc theo file") }) });
});

// H1: compare
test("source-control.compare", async ({ page }) => {
  await open(page);
  await setFake(page, {
    remoteBranches: ["origin/main"],
    compares: { t1: { ahead: 2, behind: 1, files: [{ path: "src/auth.ts", added: 5, removed: 2 }] } },
    compareDiffs: { "t1:src/auth.ts": "@@ -1 +1 @@\n-a\n+b only here" },
  } as any);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("So sánh với…") }).click();
  await page.getByRole("menu").last().getByRole("menuitem", { name: "t1" }).click();
  const dialog = page.getByRole("dialog", { name: t("So sánh {current} với {other}", { current: "main", other: "t1" }) });
  await dialog.getByRole("button", { name: "src/auth.ts" }).click();
  await expect(dialog.getByLabel("Diff src/auth.ts")).toContainText("+b only here");
  await settle(page);
  await saveFrame(page, "source-control.compare", { H1: dialog.getByLabel("Diff src/auth.ts") });
});

// I: rebase
const rebaseFake = {
  rebaseCommits: [
    { hash: H("a"), parents: [], author: "t", at: 0, subject: "add a", refs: [] },
    { hash: H("b"), parents: [], author: "t", at: 0, subject: "typo", refs: [] },
    { hash: H("c"), parents: [], author: "t", at: 0, subject: "debug log", refs: [] },
  ],
} as any;

async function rebaseDialog(page: Page) {
  await open(page, rebaseFake);
  await setFake(page, rebaseFake);
  await branchButton(page).click();
  await page.getByRole("menuitem", { name: t("Rebase lên…") }).click();
  await page.getByRole("menu").last().getByRole("menuitem", { name: "t1" }).click();
  const dialog = page.getByRole("dialog", { name: t("Rebase {current} lên {onto}", { current: "main", onto: "t1" }) });
  await expect(dialog).toContainText("3");
  return dialog;
}

test("source-control.rebase-dialog", async ({ page }) => {
  const dialog = await rebaseDialog(page);
  await settle(page);
  await saveFrame(page, "source-control.rebase-dialog", { I1: dialog.getByText(/Push --force-with-lease/) });
});

test("source-control.rebase-plan", async ({ page }) => {
  const dialog = await rebaseDialog(page);
  await dialog.getByRole("checkbox", { name: /Reorder/ }).check();
  const plan = dialog.getByRole("list", { name: t("Kế hoạch rebase") });
  await expect(plan).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.rebase-plan", { I2: plan });
});

const rebasing = async (page: Page) => {
  await open(page, {}, { rebasing: true });
  const note = page.getByRole("status", { name: t("Đang rebase") });
  await expect(note).toBeVisible();
  return note;
};

test("source-control.rebase-in-progress", async ({ page }) => {
  const note = await rebasing(page);
  await settle(page);
  await saveFrame(page, "source-control.rebase-in-progress", {
    I3: note.getByRole("button", { name: /^Continue/ }),
    I4: note.getByRole("button", { name: t("Bỏ qua commit") }),
    I5: note.getByRole("button", { name: t("Huỷ rebase") }),
  });
});

test("source-control.rebase-skip-confirm", async ({ page }) => {
  const note = await rebasing(page);
  await note.getByRole("button", { name: t("Bỏ qua commit") }).click();
  const ask = confirmDialog(page).getByText(/Skip the stuck commit/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.rebase-skip-confirm", { I4: ask });
});

test("source-control.rebase-abort-confirm", async ({ page }) => {
  const note = await rebasing(page);
  await note.getByRole("button", { name: t("Huỷ rebase") }).click();
  const ask = confirmDialog(page).getByText(/Abort the rebase/);
  await expect(ask).toBeVisible();
  await settle(page);
  await saveFrame(page, "source-control.rebase-abort-confirm", { I5: ask });
});
