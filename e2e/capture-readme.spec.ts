import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { wfAgent } from "./design-agents";
import { english, t } from "./design-frame";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";

/**
 * Not a test: it writes the README screenshots in `docs/assets/readme/` (also used by the ikeTerm-releases landing).
 * Real React app in English, fake Rust side with neutral sample data. Run: `CAPTURE=1 npx playwright test capture-readme`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/readme");
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US", permissions: ["clipboard-read", "clipboard-write"] });
const OUT = process.env.OUT ?? "docs/assets/readme";
const mod = isMacRun ? "Meta" : "Control";

const REPO = "/Users/you/todo-app";
const TREES = "/Users/you/iketerm/workspaces/todo-app";
const WORK = [
  { title: "Fix the date filter", branch: "fix/date-filter", status: "waiting", waitingFor: "Permission to edit dateFilter.ts", changed: 2, ahead: 1 },
  { title: "Add CSV export", branch: "feat/csv-export", status: "busy", changed: 5, ahead: 2 },
  { title: "Review the API", branch: "review/api", status: "busy", changed: 0, ahead: 0 },
  { title: "Write release notes", branch: "docs/release-notes", status: "idle", changed: 1, ahead: 0 },
].map((w, i) => ({ ...w, cwd: `${TREES}/${w.branch.split("/")[1]}`, sessionId: `s${i + 1}` }));

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const dot = "\x1b[32m●\x1b[0m";
const SCREENS = [
  [
    dim("> Dates show one day early in the list. Fix the filter and add a test."),
    "",
    `${dot} Read(src/lib/dateFilter.ts)`,
    `${dot} Update(src/lib/dateFilter.ts)`,
    "  \x1b[31m-  const day = new Date(value).toISOString().slice(0, 10);\x1b[0m",
    "  \x1b[32m+  const day = toLocalDay(new Date(value));\x1b[0m",
    "",
    " Do you want to make this edit to dateFilter.ts?",
    " \x1b[36m❯ 1. Yes\x1b[0m",
    "   2. Yes, allow all edits this session",
    "   3. No",
  ],
  [
    dim("> Add a CSV export button to the report page."),
    "",
    `${dot} Write(src/lib/csv.ts)`,
    `  ${dim("⎿")} Wrote 48 lines`,
    `${dot} Update(src/pages/Report.tsx)`,
    `  ${dim("⎿")} Updated with 12 additions`,
    `${dot} Bash(npm test -- csv)`,
    `  ${dim("⎿")} Running…`,
  ],
  [
    dim("> Review the API routes for missing checks."),
    "",
    `${dot} Search(pattern: "router.", path: "src/api")`,
    `  ${dim("⎿")} Found 14 files`,
    `${dot} Read(src/api/tasks.ts)`,
    `${dot} Read(src/api/session.ts)`,
  ],
  [
    dim("> Draft the release notes for 1.4."),
    "",
    `${dot} Write(docs/releases/1.4.md)`,
    `  ${dim("⎿")} Wrote 32 lines`,
    "",
    "The notes are ready to read. Three fixes, two features.",
  ],
];

const usage = (sessionId: string, i: number, model: string, turns: number, output: number, cacheRead: number) => ({
  sessionId,
  cwd: WORK[i].cwd,
  branch: WORK[i].branch,
  model,
  started: "",
  last: "",
  turns,
  input: 4_000,
  output,
  cacheCreate: 0,
  cacheRead,
});

const BASE = {
  repo: REPO,
  recent: [REPO],
  session: JSON.stringify({
    tabs: WORK.map((w) => ({ title: w.title, name: w.title, command: ["claude"], repo: REPO, cwd: w.cwd, sessionId: null })),
    active: 0,
  }),
  worktrees: [{ path: REPO, branch: "main", isMain: true }, ...WORK.map((w) => ({ path: w.cwd, branch: w.branch, isMain: false }))],
  worktreeStatus: Object.fromEntries(WORK.map((w) => [w.cwd, { changed: w.changed, ahead: w.ahead, behind: 0 }])),
  agents: Object.fromEntries(WORK.map((w, i) => [4000 + i, { status: w.status, waitingFor: w.waitingFor, sessionId: w.sessionId, name: w.title }])),
  usage: [
    usage("s1", 0, "claude-sonnet-5-5", 14, 52_000, 1_900_000),
    usage("s2", 1, "claude-opus-5-5", 6, 31_000, 880_000),
    usage("s3", 2, "claude-haiku-5-5", 9, 8_000, 240_000),
  ],
  snippets: [
    { name: "Run the tests", text: "Run the test suite and fix anything that fails.", mode: "send" },
    { name: "Review the diff", text: "Review the changes on this branch for bugs and missing tests.", mode: "type" },
  ],
  branches: { current: WORK[0].branch, local: ["main", ...WORK.map((w) => w.branch)], merging: false },
  changes: [
    { path: "src/lib/dateFilter.ts", status: "M" },
    { path: "src/lib/dateFilter.test.ts", status: "A" },
  ],
  diffs: {
    "src/lib/dateFilter.ts":
      "@@ -12,7 +12,7 @@ export function inRange(value: string, from: string, to: string) {\n   if (!value) return false;\n-  const day = new Date(value).toISOString().slice(0, 10);\n+  const day = toLocalDay(new Date(value));\n   return day >= from && day <= to;\n }\n",
  },
};

async function open(page: Page, extra: object = {}, tabs = SCREENS.length) {
  await english(page);
  await installTauri(page, { ...BASE, ...extra } as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThanOrEqual(tabs);
  const spawned = await callsTo(page, "pty_spawn");
  for (const [i, lines] of SCREENS.slice(0, tabs === 1 ? 0 : tabs).entries()) await emit(page, `pty-data:${spawned[i].args.id}`, `${lines.join("\r\n")}\r\n`);
}
async function shot(page: Page, name: string) {
  await page.mouse.move(1, 1);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}
const agentsView = (page: Page) =>
  page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();

test("workspace", async ({ page }) => {
  await open(page);
  await shot(page, "01-workspace");
});

test("panes", async ({ page }) => {
  await open(page);
  await page
    .getByRole("button", { name: t("Xem các tab của repo cạnh nhau") })
    .or(page.getByRole("button", { name: t("Xem các tab cạnh nhau") }))
    .first()
    .click();
  await shot(page, "02-panes");
});

test("agents board", async ({ page }) => {
  await open(page);
  await agentsView(page);
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: /^Board/ })
    .click();
  await shot(page, "03-agents");
});

test("changes", async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${mod}+Shift+g`);
  const panel = page.getByRole("complementary", { name: t("Panel thay đổi") });
  await panel.getByRole("button", { name: "src/lib/dateFilter.ts", exact: true }).first().click();
  await shot(page, "04-changes");
});

test("workflow diagram", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: t("Cài đặt") }).click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: "Framework" })
    .click();
  await page
    .getByRole("group", { name: t("Cách sửa") })
    .getByRole("button", { name: t("Sơ đồ") })
    .first()
    .click();
  await shot(page, "05-workflow");
});

test("jump", async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${mod}+j`);
  await page.keyboard.type("csv");
  await shot(page, "06-jump");
});

test("one prompt to many agents", async ({ page }) => {
  await open(page);
  await page
    .getByRole("button", { name: t("Gửi prompt tới nhiều agent") })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("Run the tests and fix what fails.");
  await shot(page, "08-fan-out");
});

test("new workspace", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Workspace", exact: true }).last().click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("Sort by due date");
  await page.getByRole("dialog").getByRole("textbox").last().fill("Sort the list by due date, newest first. Add a test.");
  await shot(page, "09-new-workspace");
});

test("usage", async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${mod}+Shift+u`);
  await shot(page, "11-usage");
});

test("live workflow", async ({ page }) => {
  await open(page);
  await setFake(page, {
    activity: {
      s2: {
        subagents: [],
        tasks: [],
        workflows: [
          {
            ...{ id: "wf_1", name: "feature-delivery", status: "running", summary: "CSV export", phases: ["Spec", "Build", "Verify", "Release notes"] },
            agents: [
              wfAgent("analyst", "Write the acceptance criteria", "Spec", "done"),
              wfAgent("engineer", "Build the CSV export", "Build", "done"),
              wfAgent("reviewer", "Review the diff", "Build", "done"),
              wfAgent("tester", "Run the export tests", "Verify", "running", "Bash(npm test -- csv)"),
            ],
            updated: null,
          },
        ],
      },
    },
  } as never);
  await agentsView(page);
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: /^Board/ })
    .click();
  await page.getByRole("button", { name: `${t("Xem flow của {title}", { title: "Add CSV export" })}` }).click();
  await expect(page.getByText("Run the export tests")).toBeVisible({ timeout: 10_000 });
  await shot(page, "16-live-workflow");
});

test("task board", async ({ page }) => {
  const at = "2026-12-13T09:00:00Z";
  const card = (key: number, status: string, title: string, extra: object = {}) => ({
    item: {
      ...{ id: `wi-${key}`, key: `VIEC-${key}`, type: "task", parent: null, title, description: "", criteria: "", status, rev: 1, priority: 0, labels: [] },
      ...{ assignee: null, source: null, blocked: false, blockedReason: null, repo: "todo-app", repoId: null, decidedBy: "desktop", deciderId: "d1" },
      ...{ decidedAt: at, createdAt: at, updatedAt: at },
    },
    ...{ newest: null, linked: 0, needsYou: false, why: [], cost: { usd: 0, runs: 0, costed: 0, pruned: 0 }, pr: null },
    ...extra,
  });
  const cost = (usd: number, runs: number) => ({ usd, runs, costed: runs, pruned: 0 });
  const execution = { id: "ex-1", attempt: 2, observed: "running", outcome: null, runPhase: "running", failure: null, startedAt: at, endedAt: null };
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  await open(
    page,
    {
      // one shell and no Claude session: the board starts at the top
      session: JSON.stringify({ tabs: [{ title: "Shell", command: [], repo: REPO, cwd: REPO, sessionId: null }], active: 0 }),
      agents: {},
      viec: {
        cards: [
          card(18, "todo", "Sort the list by due date"),
          card(19, "todo", "Keep the filter after a reload"),
          card(12, "doing", "Fix the date filter", {
            ...{
              needsYou: true,
              why: ["gate_pending"],
              linked: 1,
              cost: cost(1.23, 3),
              newest: { task: "tk-1", state: "running", createdAt: at, execution, run: null },
            },
          }),
          card(15, "review", "Add CSV export", { pr: "https://github.com/you/todo-app/pull/7", cost: cost(0.5, 2) }),
          card(9, "done", "Update the sidebar", { cost: cost(0.31, 1) }),
          card(7, "done", "Faster first load", { cost: cost(0.86, 2) }),
        ],
      },
    },
    1,
  );
  await agentsView(page);
  await expect(page.getByTestId("viec-view").getByText("Sort the list by due date")).toBeVisible({ timeout: 15_000 });
  await shot(page, "17-tasks");
});

test("monitor", async ({ page }) => {
  const now = Date.now();
  const monitor = (id: string, name: string, kind: string, params: object) => ({
    ...{ id, name, repo: REPO, kind, tool: "github", params, everySec: 300, on: true, target: { sessionId: "s1", name: "Fix the date filter" } },
    ...{ deliver: "auto", whenClosed: "hold", template: "{{events}}" },
  });
  const event = (n: number, monitorId: string, minutes: number, text: string) => ({ id: `e${n}`, monitorId, at: now - minutes * 60_000, text, status: "sent" });
  await open(page, {
    monitorsJson: JSON.stringify({
      monitors: [monitor("m1", "CI of my branches", "ci", { events: "fail,merged" }), monitor("m2", "Bugs assigned to me", "issue", { events: "new" })],
      ...{ snapshots: { m1: {}, m2: {} }, lastRun: { m1: now, m2: now }, errors: {}, inbox: [], pending: {} },
      events: [
        event(1, "m1", 1, "CI failed on fix/date-filter: 1 test of dateFilter"),
        event(2, "m2", 2, "New issue #31: export misses the last row"),
        event(3, "m1", 3, "Pull request #7 was merged into main"),
      ],
    }),
  });
  await page
    .getByRole("button", { name: /^Monitor/ })
    .first()
    .click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await panel.getByRole("tab", { name: t("Sự kiện") }).click();
  await shot(page, "18-monitor");
});

test("ask claude", async ({ page }) => {
  await open(page, {
    askAnswer:
      "`toISOString()` converts the date to UTC first. East of Greenwich, local midnight is still the day before in UTC, so the day moves back by one.",
  });
  const box = (await page.locator(".xterm-screen").first().boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 70);
  await page.mouse.down();
  await page.mouse.move(box.x + 560, box.y + 100, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press(`${mod}+Shift+a`);
  const ask = page.locator("section").filter({ hasText: t("Hỏi Claude") });
  await ask.getByRole("textbox").fill("Why does this move the date one day back?");
  await ask.getByRole("textbox").press("Enter");
  await expect(ask.getByText("East of Greenwich")).toBeVisible();
  await shot(page, "13-ask-claude");
});

test("themes", async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${mod}+,`);
  await shot(page, "19-themes");
});
