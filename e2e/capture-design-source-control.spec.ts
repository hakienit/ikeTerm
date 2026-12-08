import { expect, test, type Page } from "@playwright/test";
import { callsTo, setFake, type Fake } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";
import { en } from "../src/lib/en";

/**
 * Not a test: IKE-238. Saves the frames of the Source Control module (docs/design/manifest.js) from mock data only;
 * a frame is saved only when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-source-control --workers=1 --timeout=20000`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const mod = process.platform === "darwin" ? "Meta" : "Control";

/** Opens the Changes panel for a worktree. */
async function openChanges(page: Page, branches: any = {}, extra: Fake = {}) {
  await bootApp(page, {
    changes: [
      { path: "src/app.ts", status: "M", staged: false },
      { path: "src/lib.ts", status: "M", staged: true },
    ],
    commits: [
      { hash: "abc1234", subject: "Fix bug in app", author: "dev@example.com", at: Date.now() - 3600_000 },
      { hash: "def5678", subject: "Add feature", author: "dev@example.com", at: Date.now() - 86400_000 },
    ],
    stashes: [{ index: 0, message: "WIP on main: abc1234 fix", branch: "main", at: Date.now(), hash: "s123" }],
    tags: [{ name: "v1.0", hash: "abc1234", subject: "Release 1.0" }],
    ...extra,
  } as any);
  await setFake(page, {
    branches: {
      current: "main",
      local: ["main", "dev", "feature"],
      merging: false,
      rebasing: false,
      upstream: "origin/main",
      ahead: 0,
      behind: 0,
      ...branches,
    },
  });
  await page.locator("aside").getByRole("button", { name: "app", exact: true }).click();
  await page.keyboard.press(`${mod}+Shift+g`);
  await expect(page.getByRole("complementary", { name: t("Panel thay đổi") })).toBeVisible();
}

// A: Stage and commit
test("source-control.changes-list", async ({ page }) => {
  await openChanges(page);
  await saveFrame(page, "source-control.changes-list", {
    A1: page.getByRole("button", { name: t("Stage hết") }),
    A2: page.getByRole("button", { name: t("Bỏ stage hết") }),
    A5: page.getByRole("button").filter({ hasText: "Commit" }).first(),
  });
});

test("source-control.file-diff", async ({ page }) => {
  await openChanges(
    page,
    {},
    {
      diffs: {
        "src/app.ts": "@@ -10,3 +10,4 @@\n keep\n-old line\n+new line\n+more\n end",
      },
    },
  );
  await page.getByRole("button", { name: "src/app.ts", exact: true }).click();
  await saveFrame(page, "source-control.file-diff", {
    A3: page
      .locator("button")
      .filter({ hasText: /Stage|Hunk/ })
      .first(),
  });
});

// B: Sync
test("source-control.sync-ahead", async ({ page }) => {
  await openChanges(page, { ahead: 2 });
  await saveFrame(page, "source-control.sync-ahead", {
    B3: page.getByRole("button", { name: /Sync/ }).first(),
  });
});

test("source-control.sync-behind", async ({ page }) => {
  await openChanges(page, { behind: 3 });
  await saveFrame(page, "source-control.sync-behind", {
    B2: page.getByRole("button", { name: /Sync/ }).first(),
  });
});

test("source-control.sync-diverged", async ({ page }) => {
  await openChanges(page, { ahead: 1, behind: 2 });
  await saveFrame(page, "source-control.sync-diverged", {
    B5: page.getByRole("button", { name: /Sync/ }).first(),
  });
});

test("source-control.sync-no-upstream", async ({ page }) => {
  await openChanges(page, { upstream: null, ahead: 1 });
  await saveFrame(page, "source-control.sync-no-upstream", {
    B6: page
      .getByRole("button")
      .filter({ hasText: /Publish/ })
      .first(),
  });
});

test("source-control.fetch-error", async ({ page }) => {
  await openChanges(page, {}, { fetchError: "Network unreachable" });
  await saveFrame(page, "source-control.fetch-error", {
    B1: page.getByRole("img", { name: /Fetch lỗi/ }),
  });
});

// C: Local branches + H: Compare
test("source-control.branch-menu", async ({ page }) => {
  await openChanges(page);
  await page.getByRole("button").filter({ hasText: "main" }).first().click();
  await saveFrame(page, "source-control.branch-menu", {
    C1: page.getByRole("menuitem", { name: "dev" }),
    C2: page.getByRole("menuitem", { name: t("Tạo branch…") }),
    C3: page.getByRole("menuitem", { name: t("Đổi tên branch…") }),
    C4: page.getByRole("menuitem", { name: "Merge" }),
    C5: page
      .getByRole("menuitem")
      .filter({ hasText: t("Xoá branch") })
      .first(),
    H1: page.getByRole("menuitem", { name: t("So sánh với…") }),
  });
});

// D: Remote branches
test("source-control.remote-branches", async ({ page }) => {
  await openChanges(page, {}, { remoteBranches: ["origin/dev", "origin/feature"] });
  await page.getByRole("button").filter({ hasText: "main" }).first().click();
  await page.getByRole("menuitem", { name: t("Branch remote") }).click();
  await saveFrame(page, "source-control.remote-branches", {
    D1: page.getByRole("menuitem", { name: "origin/dev" }),
    D2: page.getByRole("menuitem", { name: "origin/feature" }),
  });
});

test("source-control.remote-error", async ({ page }) => {
  await openChanges(page, {}, { remoteBranchesError: "Permission denied" });
  await page.getByRole("button").filter({ hasText: "main" }).first().click();
  await page.getByRole("menuitem", { name: t("Branch remote") }).click();
  await saveFrame(page, "source-control.remote-error", {
    D3: page.getByRole("menuitem", { name: /Permission/ }),
  });
});

// E: Merge and conflicts
test("source-control.conflicts", async ({ page }) => {
  await openChanges(
    page,
    { merging: true },
    {
      changes: [
        { path: "src/app.ts", status: "U" },
        { path: "src/lib.ts", status: "U" },
      ],
    },
  );
  await saveFrame(page, "source-control.conflicts", {
    E1: page.getByRole("button", { name: t("Của mình") }).first(),
    E2: page
      .getByRole("button")
      .filter({ hasText: t("Mở merge 3 cột") })
      .first(),
    E5: page
      .getByRole("button")
      .filter({ hasText: t("Abort") })
      .first(),
    E6: page.getByRole("button", { name: t("Nhờ Claude gỡ") }),
  });
});

// F: Stash
test("source-control.stash", async ({ page }) => {
  await openChanges(page);
  await page.getByRole("button", { name: t("Stash…") }).click();
  await saveFrame(page, "source-control.stash", {
    F1: page.getByRole("textbox").first(),
  });
});

// G: History and tags
test("source-control.history", async ({ page }) => {
  await openChanges(page);
  await page.getByRole("button", { name: "History" }).click();
  await saveFrame(page, "source-control.history", {
    G1: page
      .getByRole("button")
      .filter({ hasText: /abc1234|Fix bug/ })
      .first(),
    G2: page.getByRole("textbox", { name: t("Search") }),
  });
});

test("source-control.commit-detail", async ({ page }) => {
  await openChanges(page);
  await page.getByRole("button", { name: "History" }).click();
  await page
    .getByRole("button")
    .filter({ hasText: /abc1234|Fix bug/ })
    .first()
    .click();
  await saveFrame(page, "source-control.commit-detail", {
    G3: page.getRole("heading").first(),
    G4: page.getByRole("button").filter({ hasText: /Copy/ }).first(),
    G5: page
      .getByRole("button")
      .filter({ hasText: /Branch/ })
      .first(),
    G6: page
      .getByRole("button")
      .filter({ hasText: /Explain/ })
      .first(),
    G7: page
      .getByRole("button")
      .filter({ hasText: /Undo|Revert/ })
      .first(),
  });
});

// I: Rebase
test("source-control.rebase-in-progress", async ({ page }) => {
  await bootApp(page, {
    changes: [],
  });
  await setFake(page, {
    branches: { current: "main", rebasing: true, local: ["main"], merging: false, upstream: "origin/main" },
  });
  await page.locator("aside").getByRole("button", { name: "app", exact: true }).click();
  await page.keyboard.press(`${mod}+Shift+g`);
  await expect(page.getByRole("button", { name: t("Continue") })).toBeVisible();
  await saveFrame(page, "source-control.rebase-in-progress", {
    I3: page.getByRole("button", { name: t("Continue") }),
    I4: page
      .getByRole("button")
      .filter({ hasText: t("Bỏ qua") })
      .first(),
    I5: page.getByRole("button", { name: t("Abort") }),
  });
});

// J: Tags
test("source-control.tag", async ({ page }) => {
  await openChanges(page);
  await page.getByRole("button", { name: "History" }).click();
  await page
    .getByRole("button")
    .filter({ hasText: /abc1234|Fix bug/ })
    .first()
    .click();
  const tagBtn = page.getByRole("button").filter({ hasText: /Tag/ });
  if ((await tagBtn.count()) > 0) {
    await tagBtn.click();
    await saveFrame(page, "source-control.tag", {
      J1: page.getByRole("textbox").first(),
    });
  }
});
