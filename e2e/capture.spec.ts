import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";

/**
 * Not a test: it writes the screenshots in `docs/assets/` that `docs/index.html` and `README.md` show.
 * Real React app, fake Rust side (`mock.ts`), sample data. Run: `CAPTURE=1 npx playwright test capture`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets");
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });

const OUT = "docs/assets";
const mod = "Meta";
const R = "\x1b[0m";
const dim = (s: string) => `\x1b[2m${s}${R}`;
const green = (s: string) => `\x1b[32m${s}${R}`;
const red = (s: string) => `\x1b[31m${s}${R}`;
const bold = (s: string) => `\x1b[1m${s}${R}`;

const WT = [
  { path: "/Users/dev/ikeTerm", branch: "main", isMain: true },
  { path: "/Users/dev/.iketerm/worktrees/ikeTerm/ui-polish", branch: "ui-polish", isMain: false },
  { path: "/Users/dev/.iketerm/worktrees/ikeTerm/fix-queue", branch: "fix-queue", isMain: false },
];

const agent = (status: string, name: string, extra: Record<string, unknown> = {}) => ({ status, name, sessionId: name, ...extra });
const AGENTS: NonNullable<Fake["agents"]> = {
  4000: agent("busy", "Chạy bộ test e2e"),
  4001: agent("waiting", "Làm thoáng sidebar", { waitingFor: "Xin quyền sửa Sidebar.tsx" }),
  4002: agent("idle", "Sửa hàng đợi prompt"),
  4003: agent("shell", "Chạy cargo clippy"),
};

const BASE: Fake = {
  repo: "/Users/dev/ikeTerm",
  worktrees: WT,
  agents: AGENTS,
  worktreeStatus: {
    [WT[0].path]: { changed: 0, ahead: 0, behind: 0 },
    [WT[1].path]: { changed: 3, ahead: 2, behind: 0 },
    [WT[2].path]: { changed: 1, ahead: 0, behind: 1 },
  },
  snippets: [
    { name: "Review diff", text: "Review the uncommitted changes in this worktree. List bugs first." },
    { name: "Chạy test và sửa", text: "Run the tests, fix what fails, and show me the final diff." },
    { name: "Giải thích lỗi", text: "Explain this error and propose the smallest fix." },
  ],
  usage: [
    {
      sessionId: "a",
      cwd: WT[0].path,
      branch: "main",
      model: "claude-sonnet-5-5",
      started: "",
      last: "",
      turns: 41,
      input: 9_800,
      output: 61_200,
      cacheCreate: 412_000,
      cacheRead: 5_300_000,
    },
    {
      sessionId: "b",
      cwd: WT[1].path,
      branch: "ui-polish",
      model: "claude-sonnet-5-5",
      started: "",
      last: "",
      turns: 27,
      input: 6_100,
      output: 38_400,
      cacheCreate: 230_000,
      cacheRead: 2_900_000,
    },
    {
      sessionId: "c",
      cwd: WT[2].path,
      branch: "fix-queue",
      model: "claude-haiku-5-5",
      started: "",
      last: "",
      turns: 12,
      input: 2_400,
      output: 9_900,
      cacheCreate: 61_000,
      cacheRead: 700_000,
    },
  ],
  changes: [
    { path: "src/components/Sidebar.tsx", status: "M" },
    { path: "src/components/AgentsBoard.tsx", status: "A" },
    { path: "src/index.css", status: "M" },
  ],
  diffs: {
    "src/components/Sidebar.tsx": [
      "@@ -88,7 +88,12 @@ export function Sidebar({",
      '-    <aside style={{ width }} className="relative flex shrink-0 flex-col border-r">',
      '+    <aside style={{ width }} className="relative flex shrink-0 flex-col border-r bg-sidebar">',
      "+      {waiting.length > 0 && (",
      '+        <section aria-label="Agent cần bạn" className="flex flex-col gap-2 px-3 pt-5">',
      '       <ScrollArea className="min-h-0 flex-1">',
    ].join("\n"),
  },
  askAnswer: "Lỗi này do `agents[t.id]` chưa có khi tab vừa mở và chưa được poll lần nào. Thêm `?.` hoặc bỏ qua tab chưa có trạng thái.",
};

/** Opens a Claude tab in each worktree, then fills the terminals with sample output. */
async function scene(page: Page, fake: Fake = {}) {
  await installTauri(page, { ...BASE, ...fake });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Đóng Shell" }).first().click({ force: true });
  for (const [i, branch] of ["main", "ui-polish", "fix-queue"].entries()) {
    await page.getByRole("button", { name: branch, exact: true }).click();
    await expect.poll(async () => (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).length).toBe(i + 1);
  }
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  const ids = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).map((c) => c.args.id as string);
  const say = (i: number, text: string) => emit(page, `pty-data:${ids[i]}`, text.replace(/\n/g, "\r\n"));
  await say(
    0,
    [
      dim("> Chạy bộ test e2e và sửa test nào fail"),
      "",
      `${bold("●")} Bash(npx playwright test)`,
      `  ${dim("⎿")} Running 51 tests using 4 workers`,
      `      ${green("✓")} 38 passed`,
      `      · 13 running…`,
    ].join("\n"),
  );
  await say(
    1,
    [
      dim("> Làm thoáng sidebar, ghim agent đang chờ lên đầu"),
      "",
      `${bold("●")} Read(src/components/Sidebar.tsx)`,
      `${bold("●")} Update(src/components/Sidebar.tsx)`,
      `  ${dim("⎿")} ${red("-")}  <aside style={{ width }} className="relative flex shrink-0 flex-col border-r">`,
      `     ${green("+")}  <aside style={{ width }} className="relative flex shrink-0 flex-col border-r bg-sidebar">`,
      "",
      " Do you want to make this edit?",
      `\x1b[36m ❯ 1. Yes${R}`,
      "   2. Yes, allow all edits this session",
      "   3. No",
    ].join("\n"),
  );
  await say(
    2,
    [
      dim("> Hàng đợi prompt không gửi khi agent còn lệnh nền"),
      "",
      `${bold("●")} Đã sửa. Hàng đợi chỉ gửi khi trạng thái là idle.`,
      `  ${green("✓")} 4 test pass`,
    ].join("\n"),
  );
  await say(3, [`${bold("●")} Bash(cargo clippy)`, `  ${dim("⎿")} Checking iketerm v0.1.0`, `     Finished dev profile in 14.2s`].join("\n"));
  await page.waitForTimeout(4500); // one agent_status poll
  return ids;
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

/** The sidebar row of the tab whose agent has this name. Tab titles are not unique across worktrees. */
const sidebarTab = (page: Page, agentName: string) =>
  page
    .locator("aside")
    .getByRole("button", { name: new RegExp(agentName) })
    .filter({ has: page.getByTestId("agent-line") });

test("main views", async ({ page }) => {
  test.setTimeout(120_000);
  await scene(page);
  await sidebarTab(page, "Làm thoáng sidebar").click();
  await shot(page, "01-workspace");
  await page.getByRole("button", { name: "Xem các tab cạnh nhau" }).click();
  await shot(page, "02-grid");
  await page.getByRole("button", { name: "Xem các tab cạnh nhau" }).click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.waitForTimeout(2500); // the board reads the terminal tails every 2 s
  await shot(page, "03-agents");
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Terminal" }).click();

  await page.keyboard.press(`${mod}+t`);
  await shot(page, "04-quick-launch");
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+j`);
  await shot(page, "05-jump");
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+Shift+g`);
  await page.getByRole("button", { name: "src/components/Sidebar.tsx", exact: true }).click();
  await shot(page, "06-changes");
  await page.keyboard.press(`${mod}+Shift+g`);

  await page.keyboard.press(`${mod}+Shift+u`);
  await shot(page, "07-usage");
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+Shift+p`);
  await shot(page, "08-snippets");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Gửi prompt tới nhiều agent" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Chạy lại bộ test và báo kết quả");
  await shot(page, "09-fan-out");
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+f`);
  await page.keyboard.type("passed");
  await shot(page, "10-search");
  await page.keyboard.press("Escape");
});

test("ask Claude, new task, parallel and compare", async ({ page }) => {
  test.setTimeout(120_000);
  const ids = await scene(page, {
    compareCommand: "npm test",
    diffstat: {
      "/w/app/retry-1": { files: 3, added: 42, removed: 9 },
      "/w/app/retry-2": { files: 2, added: 17, removed: 4 },
      "/w/app/retry-3": { files: 5, added: 88, removed: 31 },
    },
    checks: {
      "/w/app/retry-1": { ok: true, timedOut: false, tail: "51 passed" },
      "/w/app/retry-2": { ok: false, timedOut: false, tail: "2 failed" },
      "/w/app/retry-3": { ok: true, timedOut: false, tail: "51 passed" },
    },
  });
  await sidebarTab(page, "Làm thoáng sidebar").click();
  await emit(
    page,
    `pty-data:${ids[1]}`,
    `\r\n${red("TypeError: Cannot read properties of undefined (reading 'status')")}\r\n    at Sidebar (src/components/Sidebar.tsx:96:31)\r\n`,
  );
  await page
    .locator(".xterm-screen")
    .nth(1)
    .dblclick({ position: { x: 120, y: 60 } });
  await page.keyboard.press(`${mod}+Shift+a`);
  await page.getByRole("button", { name: "Hỏi", exact: true }).click();
  await expect(page.getByText(/chưa có khi tab vừa mở/)).toBeVisible();
  await shot(page, "11-ask-claude");
  await page.getByRole("button", { name: "Đóng", exact: true }).click();

  await page.getByRole("button", { name: "Task mới trong ikeTerm" }).click({ force: true });
  await page.getByLabel("Tên task").fill("fix-login");
  await shot(page, "12-new-task");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Gửi tới worktree mới" }).click();
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill("Thêm retry với backoff cho lệnh gọi mạng");
  await page.getByLabel("Tên chung").fill("retry");
  await page.getByLabel("Số agent").fill("3");
  await shot(page, "13-parallel");
  await page.getByRole("button", { name: /^Tạo 3 worktree$/ }).click();
  // Making the batch opens the compare table by itself.
  await page.getByRole("button", { name: "Chạy kiểm tra" }).click();
  await expect(page.getByRole("row", { name: /retry-2/ }).getByText("Lỗi")).toBeVisible({ timeout: 10_000 });
  await shot(page, "14-compare");
});

test("empty and exited states", async ({ page }) => {
  test.setTimeout(120_000);
  const ids = await scene(page);
  await emit(page, `pty-exit:${ids[2]}`);
  await page
    .locator("aside")
    .getByRole("button", { name: /đã thoát/ })
    .click();
  await shot(page, "15-exited");
  for (let i = 0; i < 4; i++)
    await page
      .getByRole("button", { name: /^Đóng Claude/ })
      .first()
      .click({ force: true });
  await setFake(page, { agents: {} });
  await shot(page, "16-empty");
});
