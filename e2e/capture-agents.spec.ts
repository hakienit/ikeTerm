import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";
import { newJob } from "../src/lib/jobs";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";

/**
 * Not a test: it writes the screenshots in `docs/assets/agents/` that `docs/agents-view.html` shows.
 * Real React app, fake Rust side (`mock.ts`), sample data. Run: `CAPTURE=1 npx playwright test capture-agents`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/agents");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1.5 });

// OUT and SUF let the same flow shots run on an older checkout for the "before" images: SUF=-before OUT=<this repo>/docs/assets/agents.
const OUT = process.env.OUT ?? "docs/assets/agents";
const SUF = process.env.SUF ?? "";
const mod = "Meta";
const R = "\x1b[0m";
const dim = (s: string) => `\x1b[2m${s}${R}`;
const green = (s: string) => `\x1b[32m${s}${R}`;
const bold = (s: string) => `\x1b[1m${s}${R}`;

const wfAgent = (agentType: string, description: string, phase: string, state: string, lastTool: string | null = null) => ({
  id: `${agentType}-${phase}`,
  agentType,
  label: description,
  phase,
  state,
  model: "claude-sonnet-5-5",
  tokens: 18_400,
  toolCalls: 12,
  durationMs: 94_000,
  lastTool,
  prompt: null,
  result: null,
});

// a job of ikeTerm's own workflow whose gate the user rejected and that is not closed: the dot on Chất lượng
const FAILED_JOB = {
  ...newJob({
    id: "f1",
    workflow: SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!,
    roles: SEED_ROLES,
    agents: {},
    repo: "/r/app",
    cwd: "/r/app",
    task: "Add CSV export",
    ticket: "TB-214",
    at: Date.now() - 3_600_000,
  }),
  incidents: [{ kind: "rejected", at: Date.now() }],
};

const FAKE: Fake = {
  jobs: JSON.stringify([FAILED_JOB]),
  agents: {
    4000: { status: "waiting", waitingFor: "Xin quyền chạy pnpm test:e2e", sessionId: "a", name: "Giao ticket DEMO-412" },
    4001: { status: "busy", sessionId: "b", name: "Sửa bộ lọc ngày" },
    4002: { status: "shell", sessionId: "c", name: "Chạy cargo clippy" },
    4003: { status: "idle", sessionId: "d", name: "Dọn CSS sidebar" },
  },
  worktreeStatus: { "/r/app": { changed: 3, ahead: 1, behind: 0 } },
  background: [{ sessionId: "bg1", id: "75d84dc0", pid: null, cwd: "/r/app", name: "Nightly audit", status: "busy" }],
  exec: {
    "git remote get-url": "git@github.com:o/r.git",
    "issue list": [
      { number: 12, title: "Crash khi tải file lớn", url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [{ name: "bug" }] },
      { number: 13, title: "Bộ lọc ngày lệch múi giờ", url: "https://github.com/o/r/issues/13", state: "OPEN", labels: [{ name: "bug" }] },
      { number: 14, title: "Thêm export CSV cho báo cáo", url: "https://github.com/o/r/issues/14", state: "OPEN", labels: [{ name: "feature" }] },
    ],
    "issue view 12": {
      number: 12,
      title: "Crash khi tải file lớn",
      url: "https://github.com/o/r/issues/12",
      body: "Steps: upload a 2 GB file.\n\nExpected: progress bar, no crash.",
    },
  },
};

const DATA = {
  digest: {
    b: {
      model: "claude-opus-5-5",
      messages: [
        { role: "user", text: "Bộ lọc ngày lệch một ngày khi ở múi giờ UTC+7, sửa giúp" },
        { role: "tool", text: "Read(src/lib/dateFilter.ts)" },
        { role: "tool", text: "Bash(npm test -- dateFilter)" },
        { role: "agent", text: 'Nguyên nhân: `new Date("2026-11-27")` đọc theo UTC. Đã đổi sang parse theo giờ địa phương và thêm test cho UTC+7.' },
      ],
      runs: [
        {
          id: "u1",
          prompt: "Bộ lọc ngày lệch một ngày khi ở múi giờ UTC+7, sửa giúp",
          started: "2026-11-27T09:00:00Z",
          last: "2026-11-27T09:06:00Z",
          outputTokens: 4200,
          inputTokens: 21000,
          tools: 9,
          agentCalls: ["toolu_1"],
        },
      ],
    },
  },
  activity: {
    a: {
      subagents: [],
      tasks: [],
      workflows: [
        {
          id: "wf_1",
          name: "ticket-delivery",
          status: "running",
          summary: "DEMO-412",
          phases: ["Spec", "Build", "Verify", "Retro"],
          agents: [
            wfAgent("product", "đọc ticket, viết acceptance", "Spec", "done"),
            wfAgent("engineering", "sửa upload theo chunk", "Build", "done"),
            wfAgent("review", "review diff", "Build", "done"),
            wfAgent("qa", "chạy e2e upload", "Verify", "running", "Bash(pnpm test:e2e)"),
          ],
          updated: null,
        },
      ],
    },
    b: {
      subagents: [
        { id: "s1", agentType: "Explore", description: "Tìm chỗ parse ngày", background: false, finished: true, lastActivity: null, toolUseId: "toolu_1" },
      ],
      tasks: [],
    },
  },
};

async function shot(page: Page, name: string) {
  await page.mouse.move(1, 1);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

/** Red boxes around what a flow changed, drawn over the page for the next screenshot. */
type Box = { x: number; y: number; width: number; height: number };
async function mark(page: Page, ...targets: (ReturnType<Page["locator"]> | Box)[]) {
  const boxes: (Box | null)[] = [];
  // a target the older code does not draw is skipped, so the same shot runs on both
  for (const t of targets) {
    if ("x" in t) boxes.push(t);
    else if (await t.count()) boxes.push(await t.first().boundingBox());
  }
  await page.evaluate((bs) => {
    for (const b of bs) {
      if (!b) continue;
      const d = document.createElement("div");
      d.dataset.mark = "";
      Object.assign(d.style, {
        position: "fixed",
        left: `${b.x - 5}px`,
        top: `${b.y - 5}px`,
        width: `${b.width + 10}px`,
        height: `${b.height + 10}px`,
        border: "3px solid #ef4444",
        borderRadius: "10px",
        zIndex: "99999",
        pointerEvents: "none",
      });
      document.body.append(d);
    }
  }, boxes);
}
const unmark = (page: Page) => page.evaluate(() => document.querySelectorAll("[data-mark]").forEach((d) => d.remove()));

/** Opens the Agents view on the board, the scene loaded. */
async function agents(page: Page) {
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await view(page, "Board");
  await expect(page.locator("main").getByTestId("agent-card").first()).toBeVisible({ timeout: 8000 });
}

const view = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "Cách xem", exact: true })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();

async function scene(page: Page, extra: Fake = {}, data: object = {}) {
  await installTauri(page, { ...FAKE, ...extra });
  await page.addInitScript(() => localStorage.removeItem("iketerm.agentsLayout"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await setFake(page, { ...DATA, ...data } as any);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press(`${mod}+t`);
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).length).toBe(4);
  const ids = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).map((c) => c.args.id as string);
  const say = (i: number, lines: string[]) => emit(page, `pty-data:${ids[i]}`, lines.join("\r\n") + "\r\n");
  await say(0, [
    `${bold("●")} Bash(pnpm test:e2e upload.spec.ts)`,
    "Bash command",
    "  pnpm test:e2e upload.spec.ts",
    "  Run the upload e2e tests",
    "Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. Yes, and don’t ask again for: pnpm test:e2e *",
    "   3. No",
    "",
    "Esc to cancel",
  ]);
  await say(1, [`${bold("●")} Update(src/lib/dateFilter.ts)`, `  ${dim("⎿")} Updated 1 file, +6 −2`, `${bold("●")} Bash(npm test -- dateFilter)`]);
  await say(2, [`${bold("●")} Bash(cargo clippy --all-targets)`, `  ${dim("⎿")} Running in the background`, dim("  Checking ike-term v0.9.0")]);
  await say(3, [`${green("✓")} Sidebar gọn lại, 2 file đổi`, "", dim("> ")]);
}

test("agents view screens", async ({ page }) => {
  await scene(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  // Board is the default layout
  await expect(page.locator("main").getByTestId("agent-card").first()).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(2200); // terminal lines refresh
  await shot(page, "01-board");

  await view(page, "Danh sách");
  await expect(page.getByTestId("agent-row").first()).toBeVisible();
  await shot(page, "02-list");

  // flow of a session that runs a Workflow: phase columns
  await page
    .getByRole("button", { name: /^Xem flow của/ })
    .first()
    .click();
  await page.waitForTimeout(800);
  await shot(page, "03-flow-workflow");

  // flow of a session without a Workflow: one column per prompt, with the conversation drawer
  await page.getByRole("button", { name: "Tổng quan" }).click();
  await page
    .getByTestId("agent-row")
    .nth(1)
    .getByRole("button", { name: /^Xem flow của/ })
    .click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Hội thoại" }).click();
  await page.waitForTimeout(600);
  await shot(page, "04-flow-prompts-chat");
  await page.getByRole("button", { name: "Tổng quan" }).click();

  await view(page, "Việc");
  await expect(page.locator("main")).toContainText("Crash khi tải file lớn", { timeout: 8000 });
  await page.getByText("Crash khi tải file lớn").first().click();
  await page.waitForTimeout(600);
  await shot(page, "05-tasks-list");

  await page.getByRole("group", { name: "Cách xem việc" }).getByRole("button", { name: "Bảng" }).click();
  await page.waitForTimeout(600);
  await shot(page, "06-tasks-board");

  await view(page, "Chất lượng");
  await page.waitForTimeout(600);
  await shot(page, "07-quality");
});

// Each flow's shots, run on this checkout (SUF="") and on the commit before the change (SUF="-before"). Same data and crop.
const views = (page: Page) => page.getByRole("group", { name: "Cách xem", exact: true });
const column = (page: Page, name: string) => page.locator("main").getByRole("region", { name, exact: true });

// B1: the row of views (Việc read once, so it can have a count)
test("b1 view counts", async ({ page }) => {
  await scene(page);
  await agents(page);
  await view(page, "Việc");
  await expect(page.locator("main")).toContainText("Crash khi tải file lớn", { timeout: 8000 });
  await view(page, "Board");
  await page.mouse.move(1, 1);
  await page.waitForTimeout(600); // the tint slides to the picked view
  await mark(page, views(page));
  await views(page)
    .locator("..")
    .screenshot({ path: `${OUT}/08-b1-view-counts${SUF}.png` });
});

// B2: the scope on "Repo này", and Chất lượng's own repo picker (before) or none (after)
test("b2 scope", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "Repo này" }).click();
  await view(page, "Chất lượng");
  await page.mouse.move(1, 1);
  await page.waitForTimeout(600);
  await mark(page, page.getByRole("group", { name: "Phạm vi" }), page.getByRole("group", { name: "Cửa sổ" }).locator(".."));
  await page.screenshot({ path: `${OUT}/09-b2-scope-quality${SUF}.png`, clip: { x: 280, y: 0, width: 1080, height: 260 } });
});

// B3: "Ẩn session rảnh quá 1 giờ" an hour on. The idle tab's worktree first has changes to review, then is clean.
test("b3 hide idle", async ({ page }) => {
  await page.clock.install();
  await scene(page);
  await agents(page);
  await page.clock.fastForward(61 * 60_000);
  const box = page.getByRole("checkbox", { name: /^Ẩn session rảnh quá 1 giờ/ });
  await box.click();
  await page.clock.runFor(3000);
  await page.mouse.move(1, 1);
  const clip = { x: 280, y: 50, width: 1080, height: 330 };
  await mark(page, box.locator(".."), column(page, "Chờ review"));
  await page.screenshot({ path: `${OUT}/10-b3-hide-idle-review${SUF}.png`, clip });
  await unmark(page);
  await setFake(page, { worktreeStatus: { "/r/app": { changed: 0, ahead: 0, behind: 0 } } });
  await page.clock.runFor(10_000);
  await page.mouse.move(1, 1);
  await mark(page, box.locator(".."), column(page, "Chờ review"));
  await page.screenshot({ path: `${OUT}/10-b3-hide-idle-clean${SUF}.png`, clip });
});

// B4: the idle tab's process exits; it sits in Xong
test("b4 exited", async ({ page }) => {
  await scene(page);
  const ids = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).map((c) => c.args.id as string);
  await emit(page, `pty-exit:${ids[3]}`);
  await setFake(page, { worktreeStatus: { "/r/app": { changed: 0, ahead: 0, behind: 0 } } });
  await agents(page);
  await expect(column(page, "Xong").getByTestId("agent-card")).toHaveCount(1, { timeout: 8000 });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(400);
  await mark(page, column(page, "Xong").getByTestId("agent-card"));
  await page.screenshot({ path: `${OUT}/11-b4-exited${SUF}.png`, clip: { x: 280, y: 50, width: 1080, height: 330 } });
});

// B5: a card in a worktree whose folder is not its branch, twelve minutes waiting, six lines in its terminal
test("b5 card", async ({ page }) => {
  await page.clock.install();
  await scene(page, {
    worktrees: [
      { path: "/r/app", branch: "main", isMain: true },
      { path: "/w/app/fix-ui", branch: "feat/login", isMain: false },
    ],
    agents: { ...FAKE.agents, 4004: { status: "waiting", waitingFor: "Xin quyền sửa LoginForm.tsx", sessionId: "e", name: "Sửa form đăng nhập" } },
  });
  await page.getByRole("button", { name: "feat/login", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).length).toBe(5);
  const id = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0)[4].args.id as string;
  const lines = [
    "● Read(src/LoginForm.tsx)",
    "● Update(src/LoginForm.tsx)",
    "  ⎿ Updated 1 file, +12 −4",
    "● Bash(npm test -- login)",
    "  ⎿ 8 passed",
    "Do you want to edit LoginForm.tsx? 1. Yes  2. No",
  ];
  await emit(page, `pty-data:${id}`, lines.join("\r\n") + "\r\n");
  await page.clock.fastForward(12 * 60_000);
  await agents(page);
  await page.clock.runFor(2500); // terminal lines refresh
  const card = column(page, "Cần bạn").getByRole("article", { name: "Sửa form đăng nhập" });
  await expect(card).toBeVisible({ timeout: 8000 });
  await page.mouse.move(1, 1);
  await mark(page, card);
  await page.screenshot({ path: `${OUT}/12-b5-card${SUF}.png`, clip: { x: 280, y: 130, width: 560, height: 520 } });
});

// B6: the list, a second repo's tab waiting for the user, the idle tab with changes to review
test("b6 list", async ({ page }) => {
  await page.clock.install();
  await scene(page);
  await page.clock.fastForward(8 * 60_000);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await view(page, "Danh sách");
  await expect(page.getByTestId("agent-row").first()).toBeVisible({ timeout: 8000 });
  await page.clock.runFor(2500); // terminal lines refresh
  await page.mouse.move(1, 1);
  const rows = page.getByTestId("agent-row");
  await mark(page, rows.first(), rows.last());
  await page.screenshot({ path: `${OUT}/13-b6-list${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 680 } });
});

// B7: the waiting card's permission buttons, then the question pane opened by clicking the card
test("b7 permission", async ({ page }) => {
  // no ikeTerm job here: a tab running a job opens its flow, not the question pane
  await scene(page, { jobs: null });
  await agents(page);
  const card = column(page, "Cần bạn").getByRole("article", { name: "Giao ticket DEMO-412" });
  await expect(card).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(2200);
  await page.mouse.move(1, 1);
  await mark(page, card);
  await page.screenshot({ path: `${OUT}/14-b7-card${SUF}.png`, clip: { x: 280, y: 130, width: 560, height: 560 } });
  await unmark(page);
  await card.getByRole("button", { name: /^Xem flow của/ }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("complementary", { name: /^Câu hỏi của/ }));
  await page.screenshot({ path: `${OUT}/14-b7-pane${SUF}.png` });
});

// B8: the board without hovering (stop and continue in sight), then a stop and its toast
test("b8 stop", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  const run = column(page, "Đang chạy").getByRole("article", { name: "Sửa bộ lọc ngày" });
  // the top-right corner of each card, where the button is (or is missing, before)
  const corner = async (card: ReturnType<Page["locator"]>) => {
    const b = (await card.boundingBox())!;
    return { x: b.x + b.width - 40, y: b.y + 4, width: 36, height: 36 };
  };
  await mark(page, await corner(run), await corner(column(page, "Chờ review").getByTestId("agent-card").first()));
  await page.screenshot({ path: `${OUT}/15-b8-board${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 360 } });
  await unmark(page);
  // the older code has the stop button only on hover
  await run.hover();
  await run.getByRole("button", { name: /^Dừng .* trên bảng$/ }).click();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(500);
  // where the toast shows: the bottom-right corner
  await mark(page, { x: 1360 - 16 - 420, y: 820 - 16 - 46, width: 420, height: 46 });
  await page.screenshot({ path: `${OUT}/15-b8-toast${SUF}.png`, clip: { x: 680, y: 620, width: 680, height: 200 } });
});

// B9: the open-terminal button in sight on each card, without hovering
test("b9 open terminal", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  const corner = async (card: ReturnType<Page["locator"]>) => {
    const b = (await card.boundingBox())!;
    return { x: b.x + b.width - 76, y: b.y + 4, width: 72, height: 36 };
  };
  await mark(
    page,
    await corner(column(page, "Đang chạy").getByTestId("agent-card").first()),
    await corner(column(page, "Chờ review").getByTestId("agent-card").first()),
  );
  await page.screenshot({ path: `${OUT}/16-b9-open${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 360 } });
});

// B10: the changes chip on a card waiting for review (kept as it is)
test("b10 changes chip", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, column(page, "Chờ review").getByRole("button", { name: /file chưa commit/ }));
  await page.screenshot({ path: `${OUT}/17-b10-changes${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 360 } });
});

// B11: the background session's card, its stop button in sight
test("b11 background", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  const card = column(page, "Đang chạy").getByRole("article", { name: "Nightly audit" });
  await card.scrollIntoViewIfNeeded();
  const b = (await card.boundingBox())!;
  await mark(page, { x: b.x + b.width - 40, y: b.y + 4, width: 36, height: 36 });
  await page.screenshot({ path: `${OUT}/18-b11-background${SUF}.png`, clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 } });
});

// B12: a background session opened as a tab (claude attach): its Continue button is off, nothing is sent to it by the app
test("b12 attach tab", async ({ page }) => {
  await scene(page, {
    background: [{ sessionId: "bg1", id: "75d84dc0", pid: 4999, cwd: "/r/app", name: "Nightly audit", status: "busy" }],
    agents: { ...FAKE.agents, 4999: { status: "idle", sessionId: "bg1", name: "Nightly audit" } },
  });
  await agents(page);
  await page.getByRole("article", { name: "Nightly audit" }).getByRole("button", { name: "Mở trong tab" }).click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  const card = page.getByRole("article", { name: "↗ Nightly audit", exact: true });
  await expect(card).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  const b = (await card.boundingBox())!;
  // the off button's tooltip, written under the card so the shot shows it
  const title = await card.getByRole("button", { name: /^Tiếp tục/ }).getAttribute("title");
  await page.evaluate(
    ([t, x, y, w]) => {
      const d = document.createElement("div");
      d.dataset.mark = "";
      d.textContent = `title: ${t}`;
      Object.assign(d.style, {
        position: "fixed",
        left: `${x}px`,
        top: `${y}px`,
        maxWidth: `${w}px`,
        font: "12px sans-serif",
        color: "#fca5a5",
        zIndex: "99999",
      });
      document.body.append(d);
    },
    [title, b.x + 8, b.y + b.height + 4, b.width - 16] as const,
  );
  await mark(page, { x: b.x + b.width - 40, y: b.y + 4, width: 36, height: 36 });
  await page.screenshot({
    path: `${OUT}/19-b12-attach${SUF}.png`,
    clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: Math.min(b.height + 76, 340) },
  });
});

/** A CI monitor that feeds "Sửa bộ lọc ngày", with one event held for the user. */
function ciMonitor() {
  const at = Date.now() - 60_000;
  const monitor = {
    id: "m1",
    name: "CI develop",
    repo: "/r/app",
    kind: "ci",
    tool: "gitlab",
    params: { events: "failed" },
    everySec: 86400,
    on: true,
    target: { sessionId: "b", name: "Sửa bộ lọc ngày" },
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  return JSON.stringify({
    monitors: [monitor],
    snapshots: { m1: {} },
    lastRun: { m1: Date.now() },
    errors: {},
    events: [{ id: "e1", monitorId: "m1", at, text: "Pipeline 12 failed", status: "held" }],
    inbox: [{ id: "i1", monitorId: "m1", at, lines: [{ text: "Pipeline 12 failed" }], prompt: "CI failed: pipeline 12" }],
  });
}

// B13: a monitor's chip under the card of the session it feeds (CI events held for the user)
test("b13 link chips", async ({ page }) => {
  const monitorsJson = ciMonitor();
  await scene(page, { monitorsJson } as Fake);
  await agents(page);
  const card = column(page, "Đang chạy").getByRole("article", { name: "Sửa bộ lọc ngày" });
  const chip = card.getByRole("button", { name: /CI develop/ });
  await expect(chip).toBeVisible({ timeout: 8000 });
  await page.mouse.move(1, 1);
  await mark(page, chip);
  const b = (await card.boundingBox())!;
  await page.screenshot({ path: `${OUT}/20-b13-chips${SUF}.png`, clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 } });
});

// B14: a prompt queued for a busy agent, its cancel button on the card
test("b14 queued", async ({ page }) => {
  await scene(page);
  await page.getByRole("button", { name: "Gửi prompt tới nhiều agent" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Chạy lại toàn bộ test");
  for (const c of await page.getByRole("dialog").getByRole("checkbox").all()) if (await c.isChecked()) await c.uncheck();
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /Sửa bộ lọc ngày/ })
    .check();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Gửi tới 1 agent/ })
    .click();
  await agents(page);
  const card = column(page, "Đang chạy").getByRole("article", { name: "Sửa bộ lọc ngày" });
  await expect(card).toContainText("1 prompt chờ", { timeout: 8000 });
  await page.mouse.move(1, 1);
  await mark(page, card.getByText("1 prompt chờ"));
  const b = (await card.boundingBox())!;
  await page.screenshot({ path: `${OUT}/21-b14-queued${SUF}.png`, clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40 } });
});

// B15: the empty Agents view, no Claude tab yet
test("b15 empty", async ({ page }) => {
  await installTauri(page, { ...FAKE, background: [] });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByText("Chưa có agent nào")).toBeVisible({ timeout: 8000 });
  await page.mouse.move(1, 1);
  // the empty state's buttons, under its title
  const t = (await page.getByText("Chưa có agent nào").boundingBox())!;
  await mark(page, { x: t.x + t.width / 2 - 150, y: t.y + 80, width: 300, height: 120 });
  await page.screenshot({ path: `${OUT}/22-b15-empty${SUF}.png`, clip: { x: 280, y: 200, width: 1080, height: 420 } });
});

// F1: a session's flow header, the session in a worktree of its own with a prompt queued
test("f1 flow header", async ({ page }) => {
  await scene(page, {
    worktrees: [
      { path: "/r/app", branch: "main", isMain: true },
      { path: "/w/app/fix-ui", branch: "feat/login", isMain: false },
    ],
    agents: { ...FAKE.agents, 4004: { status: "busy", sessionId: "e", name: "Sửa form đăng nhập" } },
    jobs: null,
  });
  await page.getByRole("button", { name: "feat/login", exact: true }).click();
  await page.getByRole("button", { name: "Gửi prompt tới nhiều agent" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Chạy lại toàn bộ test");
  for (const c of await page.getByRole("dialog").getByRole("checkbox").all()) if (await c.isChecked()) await c.uncheck();
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: /Sửa form đăng nhập/ })
    .check();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Gửi tới 1 agent/ })
    .click();
  await agents(page);
  await page
    .getByRole("article", { name: "Sửa form đăng nhập" })
    .getByRole("button", { name: /^Xem flow của/ })
    .click();
  const head = page.getByRole("button", { name: "Tổng quan" }).locator("..");
  await expect(head).toContainText("1 prompt chờ", { timeout: 8000 });
  await page.mouse.move(1, 1);
  await mark(page, head.getByText("feat/login"), head.getByText("1 prompt chờ"));
  await page.screenshot({ path: `${OUT}/23-f1-header${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 120 } });
});

/** Opens the flow of the session that runs the ticket-delivery Workflow (it waits for the user, so through its question pane). */
async function workflowFlow(page: Page) {
  await scene(page, { jobs: null });
  await agents(page);
  await page
    .getByRole("article", { name: "Giao ticket DEMO-412" })
    .getByRole("button", { name: /^Xem flow của/ })
    .click();
  const pane = page.getByRole("complementary", { name: /^Câu hỏi của/ });
  if (await pane.count()) await pane.getByRole("button", { name: "Xem flow" }).click();
  await expect(page.getByRole("group", { name: "Luồng" })).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
}

// F2–F6: the flow of a session that runs a Workflow
test("f2 to f6 workflow flow", async ({ page }) => {
  await workflowFlow(page);
  await mark(page, page.getByRole("group", { name: "Luồng" }));
  await page.screenshot({ path: `${OUT}/24-f2-runs${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 140 } });
  await unmark(page);
  await mark(
    page,
    page
      .locator("section[aria-label]")
      .filter({ has: page.locator("h3") })
      .first()
      .locator(".."),
  );
  await page.screenshot({ path: `${OUT}/25-f3-phases${SUF}.png`, clip: { x: 280, y: 180, width: 1080, height: 300 } });
  await unmark(page);
  await mark(page, page.getByText("chuyển kết quả").locator(".."));
  await page.screenshot({ path: `${OUT}/27-f6-lines${SUF}.png`, clip: { x: 280, y: 180, width: 1080, height: 640 } });
  await unmark(page);
  // F5: a card picked: its details in the drawer
  await page.getByTestId("flow-card").first().click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("complementary", { name: "Chi tiết" }));
  await page.screenshot({ path: `${OUT}/26-f5-card${SUF}.png` });
});

// F4: the flow of a session with no Workflow: a column per prompt
test("f4 prompt flow", async ({ page }) => {
  await scene(page, { jobs: null });
  await agents(page);
  await page
    .getByRole("article", { name: "Sửa bộ lọc ngày" })
    .getByRole("button", { name: /^Xem flow của/ })
    .click();
  await expect(page.getByTestId("flow-card").first()).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByTestId("flow-card").first().locator(".."));
  await page.screenshot({ path: `${OUT}/28-f4-prompts${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 520 } });
});

// F7–F10: a link chip opens the flow with the link picked (held event in the drawer), the Links strip, a new monitor, back
test("f7 to f10 links", async ({ page }) => {
  await scene(page, { monitorsJson: ciMonitor(), jobs: null } as Fake);
  await agents(page);
  await page
    .getByRole("article", { name: "Sửa bộ lọc ngày" })
    .getByRole("button", { name: /CI develop/ })
    .click();
  const drawer = page.getByRole("complementary", { name: "Chi tiết" });
  await expect(drawer).toContainText("Pipeline 12 failed", { timeout: 8000 });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, drawer);
  await page.screenshot({ path: `${OUT}/30-f8-held${SUF}.png` });
  await unmark(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const graph = page.getByRole("img", { name: /^Liên kết vào và ra của/ });
  await mark(page, graph.locator("..").locator(".."));
  await page.screenshot({ path: `${OUT}/29-f7-links${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 360 } });
  await unmark(page);
  await mark(page, page.getByRole("button", { name: /Monitor cho session này/ }));
  await page.screenshot({ path: `${OUT}/31-f9-monitor${SUF}.png`, clip: { x: 280, y: 130, width: 1080, height: 260 } });
  await unmark(page);
  await page.getByRole("button", { name: "Tổng quan" }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, views(page).locator(".."));
  await page.screenshot({ path: `${OUT}/32-f10-back${SUF}.png`, clip: { x: 270, y: 70, width: 1090, height: 360 } });
});

// C1–C5: the conversation drawer of a session, chat then CLI
test("c1 to c5 conversation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await scene(page, { jobs: null });
  await agents(page);
  await page
    .getByRole("article", { name: "Sửa bộ lọc ngày" })
    .getByRole("button", { name: /^Xem flow của/ })
    .click();
  await page.getByRole("button", { name: "Hội thoại" }).click();
  const drawer = page.getByRole("complementary", { name: "Chi tiết" });
  await expect(drawer).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("group", { name: "Cách xem hội thoại" }));
  await page.screenshot({ path: `${OUT}/33-c1-drawer${SUF}.png` });
  await unmark(page);
  await mark(page, page.getByRole("log", { name: "Hội thoại" }));
  await page.screenshot({ path: `${OUT}/36-c4-chat${SUF}.png` });
  await unmark(page);
  await mark(page, page.getByRole("textbox", { name: /^Nhắn cho/ }).locator("../.."));
  await page.screenshot({ path: `${OUT}/34-c2-send${SUF}.png`, clip: { x: 930, y: 820 - 240, width: 430, height: 240 } });
  await unmark(page);
  await page.getByRole("group", { name: "Cách xem hội thoại" }).getByRole("button", { name: "CLI" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByLabel("Terminal của phiên"));
  await page.screenshot({ path: `${OUT}/37-c5-cli${SUF}.png` });
});

// J: an ikeTerm job on the "Giao ticket DEMO-412" tab (session a), its stage runs read from that session
const FEATURE = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;
const JOB = {
  ...newJob({
    id: "a1b2c3",
    workflow: FEATURE,
    roles: SEED_ROLES,
    agents: {},
    repo: "/r/app",
    cwd: "/r/app",
    task: "Thêm export CSV",
    ticket: "TB-214",
    at: Date.now() - 3_600_000,
  }),
};
const stage = (n: number, status: string, extra: object = {}) => ({
  id: `wf_${n}`,
  name: `ike-a1b2c3-${n}`,
  status: "completed",
  summary: "",
  phases: [],
  agents: [],
  updated: Date.now() - 60_000 + n,
  result: { ikeJob: "a1b2c3", ikeStage: FEATURE.stages[n - 1].id, status, results: [], ...extra },
});
/** The scene with only the job's tab waiting on it: the other tabs keep their own state. */
async function jobScene(page: Page, runs: object[], jobOver: object = {}) {
  await scene(page, { jobs: JSON.stringify([{ ...JOB, ...jobOver }]) }, { activity: { ...DATA.activity, a: { subagents: [], tasks: [], workflows: runs } } });
  await agents(page);
  const card = page.getByRole("article", { name: "Giao ticket DEMO-412" });
  await expect(card).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(3500); // the activity poll
  await page.mouse.move(1, 1);
  return card;
}
const cardShot = async (page: Page, card: ReturnType<Page["locator"]>, file: string) => {
  const b = (await card.boundingBox())!;
  await page.screenshot({ path: `${OUT}/${file}${SUF}.png`, clip: { x: b.x - 20, y: b.y - 20, width: b.width + 40, height: Math.min(b.height + 40, 640) } });
};

test("j3 j4 job at its gate", async ({ page }) => {
  const card = await jobScene(page, [
    stage(1, "GATE", { gate: "Duyệt spec và kế hoạch", results: [{ role: "Business Analyst", summary: "6 tiêu chí chấp nhận", findings: [] }] }),
  ]);
  await mark(
    page,
    card
      .getByRole("button", { name: /^Duyệt|^Từ chối/ })
      .first()
      .locator(".."),
  );
  await cardShot(page, card, "38-j4-gate");
  await unmark(page);
  await mark(page, card.locator('[data-testid=job-bar], [aria-label*="giai đoạn" i]').first());
  await cardShot(page, card, "39-j3-bar");
});

// J3/T8: the job ran in the "Giao ticket DEMO-412" tab (seq 1; seq 0 is the tab the app opens), the other tabs share its folder
test("j3 job only on its own tab", async ({ page }) => {
  await jobScene(page, [stage(1, "GATE", { gate: "Duyệt spec và kế hoạch" })], { tabSeq: 1 });
  await mark(page, page.locator("main").getByRole("region", { name: "Cần bạn", exact: true }));
  await page.screenshot({ path: `${OUT}/60-j3-own-tab${SUF}.png` });
});

test("j5 failed stage", async ({ page }) => {
  const card = await jobScene(page, [stage(1, "FAILED")]);
  await mark(page, card.getByRole("button", { name: /^Chạy lại giai đoạn/ }));
  await cardShot(page, card, "40-j5-failed");
});

test("j6 manual stage", async ({ page }) => {
  const card = await jobScene(page, [stage(1, "DONE"), stage(2, "DONE"), stage(3, "DONE")]);
  await mark(
    page,
    card
      .getByRole("button", { name: /giai đoạn 4/ })
      .first()
      .locator(".."),
  );
  await cardShot(page, card, "41-j6-manual");
});

test("j7 j8 job complete and its flow", async ({ page }) => {
  const done = FEATURE.stages.map((st, i) => (st.mode === "manual" ? null : stage(i + 1, "DONE"))).filter(Boolean) as object[];
  const card = await jobScene(page, done, { manualDone: FEATURE.stages.filter((st) => st.mode === "manual").map((st) => st.id) });
  await mark(page, card.getByRole("button", { name: /^Đóng job/ }));
  await cardShot(page, card, "42-j7-close");
  await unmark(page);
  await card.getByRole("button", { name: "Xem job" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("group", { name: "Luồng" }));
  await page.screenshot({ path: `${OUT}/43-j8-flow${SUF}.png` });
});

// J1, J2: a gate rule of the Library holds the "Dọn CSS sidebar" session's finished run (session d)
test("j1 j2 gate rule", async ({ page }) => {
  const rule = {
    id: "g1",
    repo: "/r/app",
    workflow: "feature",
    label: "Chờ duyệt kế hoạch",
    field: "status",
    equals: "GATE1",
    show: "plan.summary",
    actions: [
      { label: "Duyệt", prompt: 'duyệt plan. Chạy lại {{workflow}} với gate1="approved" cho run {{runId}}.' },
      { label: "Từ chối", prompt: "Từ chối run {{runId}}. Lý do: " },
    ],
  };
  const run = {
    id: "wf_9",
    name: "feature",
    status: "completed",
    summary: "",
    phases: ["Plan"],
    agents: [],
    updated: Date.now() - 30_000,
    result: { stage: "gate1", status: "GATE1", plan: { summary: "3 file đổi, rủi ro HIGH: parser ngày" } },
  };
  await scene(page, { gateRules: JSON.stringify([rule]), jobs: null } as Fake, {
    activity: { ...DATA.activity, d: { subagents: [], tasks: [], workflows: [run] } },
  });
  await agents(page);
  const card = column(page, "Cần bạn").getByRole("article", { name: "Dọn CSS sidebar" });
  await expect(card).toBeVisible({ timeout: 8000 });
  await page.mouse.move(1, 1);
  await mark(page, card.getByRole("button", { name: /^Duyệt/ }).locator(".."));
  await cardShot(page, card, "44-j1-gate");
  await unmark(page);
  await card.getByRole("button", { name: "Xem kết quả" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("complementary", { name: "Chi tiết" }));
  await page.screenshot({ path: `${OUT}/45-j2-result${SUF}.png` });
});

// W1–W4: the run-workflow dialog from the Agents view
test("w1 to w4 run dialog", async ({ page }) => {
  await scene(page);
  await agents(page);
  await page.getByRole("button", { name: "Chạy quy trình" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Chạy quy trình" })).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, dialog);
  await page.screenshot({ path: `${OUT}/46-w1-dialog${SUF}.png` });
});

// W5: a ticket lookup that fails, then one that works (the dialog opened from Việc → Giao cho agent…)
test("w5 ticket lookup", async ({ page }) => {
  await scene(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await view(page, "Việc");
  await expect(page.locator("main")).toContainText("Crash khi tải file lớn", { timeout: 8000 });
  await page.getByText("Crash khi tải file lớn").first().click();
  await page.getByRole("button", { name: "Giao cho agent…" }).click();
  const dialog = page.getByRole("dialog");
  const ticket = dialog.getByLabel("Ticket");
  await ticket.fill("#99");
  await dialog.getByRole("button", { name: "Lấy từ ticket" }).click();
  await expect(dialog.getByText("Không đọc được ticket này.")).toBeVisible({ timeout: 8000 });
  await ticket.fill("#12");
  await dialog.getByRole("button", { name: "Lấy từ ticket" }).click();
  await page.waitForTimeout(1200);
  await page.mouse.move(1, 1);
  const row = ticket.locator("..");
  await mark(page, row);
  const b = (await row.boundingBox())!;
  await page.screenshot({ path: `${OUT}/47-w5-lookup${SUF}.png`, clip: { x: b.x - 30, y: b.y - 60, width: Math.min(b.width + 60, 760), height: 200 } });
});

/** The Việc pane with its tickets read. */
async function tasks(page: Page) {
  await scene(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await view(page, "Việc");
  await expect(page.locator("main")).toContainText("Crash khi tải file lớn", { timeout: 8000 });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
}

// T1–T5: the list of tickets, its filters, a ticket's text and the give button
test("t1 to t5 tasks list", async ({ page }) => {
  await tasks(page);
  await mark(page, page.getByRole("group", { name: "Cách xem việc" }));
  await page.screenshot({ path: `${OUT}/48-t1-layout${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 400 } });
  await unmark(page);
  await mark(page, page.getByText("NGUỒN", { exact: false }).first().locator("..").locator(".."));
  await page.screenshot({ path: `${OUT}/49-t2-filters${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 760 } });
  await unmark(page);
  await page.getByText("Crash khi tải file lớn").first().click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("region", { name: "Chi tiết việc" }));
  await page.screenshot({ path: `${OUT}/50-t4-detail${SUF}.png` });
  await unmark(page);
  await page.getByRole("button", { name: "Giao cho agent…" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("dialog").getByLabel("Ticket").locator("..").locator(".."));
  await page.screenshot({ path: `${OUT}/51-t5-give${SUF}.png` });
});

// T7–T10: the board of tickets and its columns dialog
test("t7 to t10 tasks board", async ({ page }) => {
  await tasks(page);
  await page.getByRole("group", { name: "Cách xem việc" }).getByRole("button", { name: "Bảng" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("region", { name: "Bảng việc" }));
  await page.screenshot({ path: `${OUT}/52-t7-board${SUF}.png` });
  await unmark(page);
  await mark(page, page.getByRole("region", { name: "Phiên chưa gắn việc" }));
  await page.screenshot({ path: `${OUT}/53-t8-loose${SUF}.png` });
  await unmark(page);
  await page.getByRole("button", { name: "Cột…" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("dialog"));
  await page.screenshot({ path: `${OUT}/54-t10-columns${SUF}.png` });
});

// Q: the Chất lượng tab over a month of jobs: closed ones (one failed), one open with its trace
test("q quality", async ({ page }) => {
  const DAY = 86_400_000;
  const job = (id: string, over: object = {}) => ({ ...JOB, id, createdAt: Date.now() - 5 * DAY, ...over });
  const jobs = [
    job("c1", { closed: true, closedAt: Date.now() - 3 * DAY }),
    job("c2", { closed: true, closedAt: Date.now() - 2 * DAY }),
    job("c3", {
      closed: true,
      closedAt: Date.now() - DAY,
      task: "Sửa bộ lọc ngày",
      ticket: "TB-210",
      incidents: [{ kind: "live-failed", at: Date.now() - DAY }],
    }),
    job("o1", { task: "Thêm export CSV", ticket: "TB-214", manualDone: FEATURE.stages.filter((s) => s.mode === "manual").map((s) => s.id) }),
  ];
  await scene(page, { jobs: JSON.stringify(jobs) });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await view(page, "Chất lượng");
  await expect(page.locator('[data-kpi="counts"]')).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("group", { name: "Cửa sổ" }), page.getByRole("group", { name: "Phạm vi" }));
  await page.screenshot({ path: `${OUT}/55-q1-window${SUF}.png`, clip: { x: 280, y: 60, width: 1080, height: 400 } });
  await unmark(page);
  await mark(page, page.getByRole("table").first(), page.getByRole("table", { name: "Theo repo" }));
  await page.screenshot({ path: `${OUT}/56-q2-causes${SUF}.png`, clip: { x: 280, y: 180, width: 1080, height: 420 } });
  await unmark(page);
  const trace = page.locator(`[data-job="o1"]`);
  await trace.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.mouse.move(1, 1);
  await mark(page, trace);
  await page.screenshot({ path: `${OUT}/57-q4-trace${SUF}.png` });
  await unmark(page);
  await trace.getByRole("button", { name: "Đóng ticket…" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("dialog"));
  await page.screenshot({ path: `${OUT}/58-q7-close${SUF}.png` });
});

test("l3 task review and pull request", async ({ page }) => {
  const file = (path: string, more: Record<string, unknown> = {}) => ({
    path,
    status: "M",
    added: 12,
    removed: 3,
    committed: true,
    uncommitted: false,
    ...more,
  });
  await installTauri(page, {
    hostTasks: [
      {
        id: "tk-1",
        title: "Sửa lỗi đăng nhập",
        prompt: "Form đăng nhập báo sai khi mật khẩu có dấu cách.",
        cwd: "/w/app",
        repo: null,
        desired: "active",
        observed: "succeeded",
        createdAt: "2026-12-07T09:00:00Z",
        updatedAt: "2026-12-07T09:20:00Z",
        legacy: null,
      },
    ],
    review: {
      cwd: "/w/app",
      branch: "main",
      base: "origin/main",
      bases: ["origin/develop", "origin/main"],
      onBase: true,
      blocked: null,
      ahead: 0,
      files: [
        file("src/auth/login.ts", { committed: false, uncommitted: true }),
        file("src/auth/login.test.ts", { status: "?", added: 24, removed: 0, committed: false, uncommitted: true }),
      ],
      forge: "github",
      stamp: "s1",
    },
  } as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  const view = page.getByTestId("host-tasks");
  await view.getByTestId("task-tk-1").click();
  await view.getByRole("button", { name: "Xem thay đổi" }).click();
  const dlg = page.getByTestId("task-review");
  await dlg.getByRole("button", { name: "src/auth/login.ts" }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/67-l3-review${SUF}.png` });
  await dlg.getByRole("button", { name: "Tạo PR…" }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/68-l3-create-pr${SUF}.png` });
});
