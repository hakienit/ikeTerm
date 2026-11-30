import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri } from "./mock";

/**
 * Not a test: it writes the README screenshots in `docs/assets/readme/` (also used by the ikeTerm-releases landing).
 * Real React app, fake Rust side with neutral sample data. Run: `CAPTURE=1 npx playwright test capture-readme`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/readme");
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] });
const OUT = "docs/assets/readme";
const mod = process.platform === "darwin" ? "Meta" : "Control";
const tab = (title: string, cwd: string) => ({ title, command: ["claude"], repo: "/Users/you/todo-app", cwd, sessionId: null, name: title });
const SESSION = JSON.stringify({
  tabs: [
    tab("Fix the date filter", "/Users/you/todo-app"),
    tab("Add CSV export", "/Users/you/todo-app"),
    tab("Review the API", "/Users/you/todo-app"),
    tab("Write release notes", "/Users/you/todo-app"),
  ],
  active: 0,
});
const AGENTS = {
  4000: { status: "waiting", waitingFor: "permission prompt", sessionId: "s1", name: "Fix the date filter" },
  4001: { status: "busy", sessionId: "s2", name: "Add CSV export" },
  4002: { status: "busy", sessionId: "s3", name: "Review the API" },
  4003: { status: "idle", sessionId: "s4", name: "Write release notes" },
};
const SCREEN = [
  "\x1b[2m> Dates show one day early in the list. Fix the filter and add a test.\x1b[0m",
  "",
  "\x1b[32m●\x1b[0m Read(src/lib/dateFilter.ts)",
  "\x1b[32m●\x1b[0m Update(src/lib/dateFilter.ts)",
  "  \x1b[31m-  const day = new Date(value).toISOString().slice(0, 10);\x1b[0m",
  "  \x1b[32m+  const day = toLocalDay(new Date(value));\x1b[0m",
  "",
  " Do you want to make this edit to dateFilter.ts?",
  " \x1b[36m❯ 1. Yes\x1b[0m",
  "   2. Yes, allow all edits this session",
  "   3. No",
].join("\r\n");

const USAGE = (
  [
    ["s1", "/Users/you/todo-app", "main", "claude-sonnet-5-5", 14, 52_000, 1_900_000],
    ["s2", "/Users/you/todo-app", "main", "claude-opus-5-5", 6, 31_000, 880_000],
    ["s3", "/Users/you/todo-app", "main", "claude-haiku-5-5", 9, 8_000, 240_000],
  ] as const
).map(([sessionId, cwd, branch, model, turns, output, cacheRead]) => ({
  sessionId,
  cwd,
  branch,
  model,
  started: "",
  last: "",
  turns,
  input: 4_000,
  output,
  cacheCreate: 0,
  cacheRead,
}));
const SNIPPETS = [
  { name: "Run the tests", text: "Run the test suite and fix anything that fails.", mode: "send" },
  { name: "Review the diff", text: "Review the changes on this branch for bugs and missing tests.", mode: "type" },
  { name: "Write a commit message", text: "Write a short commit message for the staged changes.", mode: "type" },
];

async function open(page: Page, extra: object = {}) {
  await installTauri(page, {
    session: SESSION,
    agents: AGENTS,
    usage: USAGE,
    snippets: SNIPPETS,
    repo: "/Users/you/todo-app",
    recent: ["/Users/you/todo-app"],
    ...extra,
  } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(3);
  const first = (await callsTo(page, "pty_spawn"))[0].args.id as string;
  await emit(page, `pty-data:${first}`, SCREEN + "\r\n");
  await page.waitForTimeout(800);
}

test("readme shots", async ({ page }) => {
  await open(page, {
    changes: [
      { path: "src/lib/dateFilter.ts", status: "M" },
      { path: "src/lib/dateFilter.test.ts", status: "A" },
    ],
    diffs: {
      "src/lib/dateFilter.ts":
        "@@ -12,7 +12,7 @@ export function inRange(value: string, from: string, to: string) {\n-  const day = new Date(value).toISOString().slice(0, 10);\n+  const day = toLocalDay(new Date(value));\n   return day >= from && day <= to;\n }\n",
    },
  });
  await page.screenshot({ path: `${OUT}/01-workspace.png` });
  await page.keyboard.press(`${mod}+Shift+g`);
  const panel = page.getByRole("complementary", { name: "Panel thay đổi" });
  await panel
    .getByRole("button", { name: "src/lib/dateFilter.ts", exact: true })
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/04-changes.png` });
  await page.keyboard.press(`${mod}+Shift+g`);

  await page.keyboard.press(`${mod}+d`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/02-panes.png` });

  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/03-agents.png` });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Terminal" }).click();

  await page.keyboard.press(`${mod}+j`);
  await page.keyboard.type("csv");
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/06-jump.png` });
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+t`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/07-quick-launch.png` });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Gửi prompt tới nhiều agent" }).first().click();
  await page.waitForTimeout(600);
  await page
    .getByRole("dialog")
    .getByRole("textbox")
    .first()
    .fill("Run the tests and fix what fails.")
    .catch(() => {});
  await page.screenshot({ path: `${OUT}/08-fan-out.png` });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Workspace", exact: true }).last().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/09-new-workspace.png` });
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+Shift+p`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/10-saved-prompts.png` });
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${mod}+Shift+u`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/11-usage.png` });
  await page.keyboard.press("Escape");

  await page.locator(".xterm-screen").first().click();
  await page.keyboard.press(`${mod}+f`);
  await page.keyboard.type("date");
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/12-search.png` });
  await page.keyboard.press("Escape");

  const box = (await page.locator(".xterm-screen").first().boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 90);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 20, box.y + 170, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press(`${mod}+Shift+a`);
  await page.waitForTimeout(600);
  await page.keyboard.type("Why does this move the date one day back?");
  await page.screenshot({ path: `${OUT}/13-ask-claude.png` });
  await page.locator("section").filter({ hasText: "Hỏi Claude" }).getByRole("button", { name: "Đóng", exact: true }).click();

  const last = (await callsTo(page, "pty_spawn")).at(-1)!.args.id as string;
  await emit(page, `pty-exit:${last}`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/14-exited.png` });

  await page.getByRole("button", { name: "Cài đặt" }).click();
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Cách sửa" }).getByRole("button", { name: "Sơ đồ" }).first().click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/05-workflow.png` });
});

test("readme empty", async ({ page }) => {
  await installTauri(page, { session: JSON.stringify({ tabs: [], active: 0 }), repo: "/Users/you/todo-app", recent: ["/Users/you/todo-app"] } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.locator("aside").getByRole("button", { name: "todo-app", exact: true }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/15-empty.png` });
});
