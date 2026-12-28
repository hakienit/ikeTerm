import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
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

const mod = isMacRun ? "Meta" : "Control";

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
    A5: page.getByRole("button", { name: /^Commit \d+ files?$/ }),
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
    A3: page.getByRole("button", { name: t("Stage hunk") }),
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
    B1: page.getByRole("img", { name: /Fetch failed: Network unreachable/ }),
  });
});

// C, D: branches are in capture-design-source-control-more.spec.ts
test("source-control.remote-error", async ({ page }) => {
  await openChanges(page, {}, { remoteBranchesError: "Permission denied" });
  await page.getByRole("button", { name: /^Current branch/ }).click();
  await page.getByRole("menuitem", { name: t("Branch remote") }).click();
  await saveFrame(page, "source-control.remote-error", {
    D3: page
      .getByRole("menu")
      .last()
      .getByText(/Could not list remote branches: Permission denied/),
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
