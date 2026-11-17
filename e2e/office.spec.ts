import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

// The Office view draws with three.js, so this spec turns WebGL on like webgl.spec.ts.
const mod = "Meta";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
// WebGL scenes take ~20 s alone and longer when the whole suite runs in parallel.
test.describe.configure({ timeout: 60_000 });

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.goto("/");
  // The app opens one Shell tab at startup.
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

/** Id the app gave the n-th spawned terminal. */
async function spawnedId(page: Page, n = 0) {
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(n);
  return (await callsTo(page, "pty_spawn"))[n].args.id as string;
}

async function openClaudeTab(page: Page) {
  await page.keyboard.press(`${mod}+t`);
  // The first group is the first repo ("app"); its second item is the Claude preset.
  await page.getByRole("option", { name: "Claude" }).first().click();
}

test("the Office view shows agents as chibis, answers a permission prompt in place, and chats with an agent", async ({ page }) => {
  await boot(page, {
    agents: {
      4000: { status: "waiting", waitingFor: "permission prompt", sessionId: "a", name: null },
      4001: { status: "idle", sessionId: "b", name: null },
    },
  });
  await setFake(page, {
    digest: {
      b: {
        model: "claude-opus-5-5",
        effort: "medium",
        contextUsed: 50000,
        started: null,
        lastActivity: null,
        messages: [
          { role: "user", text: "Fix the tests" },
          { role: "agent", text: "Done." },
        ],
      },
    },
  } as any);
  await openClaudeTab(page); // 4000
  await openClaudeTab(page); // 4001
  const waitingId = await spawnedId(page, 1),
    idleId = await spawnedId(page, 2);
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(toggle.getByRole("button", { name: "Office" })).toHaveAttribute("aria-pressed", "true");
  // One click on the pin over the waiting agent answers the prompt: "1" allows, written to its terminal.
  const pin = page.locator(".askpin");
  await expect(pin).toHaveCount(1, { timeout: 10000 });
  await pin.getByRole("button", { name: "Cho phép", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "pty_write")).map((c) => c.args)).toContainEqual({ id: waitingId, data: "1" });
  // The idle agent's name tag opens its chat, filled from the transcript digest; Send pastes and submits.
  const idleTab = (await page.locator(".lbl-agent").allTextContents())[1];
  await page.locator(".lbl-agent").getByText(idleTab, { exact: true }).click();
  await expect(page.locator(".msg.agent")).toHaveText("Done.");
  await expect(page.locator(".info")).toContainText("claude-opus-5-5");
  await page.getByRole("textbox", { name: /^Nhắn cho/ }).fill("Run them again");
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "pty_write")).filter((c) => c.args.id === idleId).map((c) => c.args.data)).toContain("\r");
  expect(
    (await callsTo(page, "pty_write"))
      .filter((c) => c.args.id === idleId)
      .map((c) => c.args.data)
      .join(""),
  ).toContain("Run them again");
  // A message to the waiting agent is queued, never pasted with Enter: that Enter would approve its prompt.
  // Esc in the composer keeps typing safe, so leave it before closing the card.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  const waitingTab = (await page.locator(".lbl-agent").allTextContents())[0];
  await page.locator(".lbl-agent").getByText(waitingTab, { exact: true }).click();
  await page.getByRole("textbox", { name: /^Nhắn cho/ }).fill("no, do not run that");
  await page.getByRole("button", { name: "Xếp hàng", exact: true }).click();
  await page.waitForTimeout(500);
  expect((await callsTo(page, "pty_write")).filter((c) => c.args.id === waitingId).map((c) => c.args.data)).toEqual(["1"]);
  // ikeTerm supports Claude Code only, so "Giao việc" offers no other agent.
  await expect(page.locator("#of-aAgent [role=option]")).toHaveText(["Claude Code"]);
  // Back to the terminal: the office stays mounted but hidden.
  await toggle.getByRole("button", { name: "Terminal" }).click();
  await expect(page.locator("[aria-hidden='true']:has(> .office-root)")).toHaveCount(1);
  await expect(toggle.getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});

test("an agent reply in the Office chat is drawn as markdown, not raw text", async ({ page }) => {
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "b", name: null } },
  });
  await setFake(page, {
    digest: {
      b: {
        model: "claude-haiku-5-5",
        effort: "low",
        contextUsed: 1000,
        started: null,
        lastActivity: null,
        messages: [{ role: "agent", text: "**Bold** and `code`\n- item one\n```\nlet x = 1 <b>\n```" }],
      },
    },
  } as any);
  await openClaudeTab(page);
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Office" }).click();
  await page.locator(".lbl-agent").first().click();
  const msg = page.locator(".msg.agent").first();
  await expect(msg.locator("strong")).toHaveText("Bold");
  await expect(msg.locator("code").first()).toHaveText("code");
  await expect(msg.locator("pre.code")).toContainText("let x = 1 <b>");
  await expect(msg).not.toContainText("**");
  // Raw HTML from the reply is shown as text, never as an element.
  await expect(msg.locator("b")).toHaveCount(0);
});

test("a hidden Office does not redraw for new tabs, and shows them when it opens again", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null }, 4001: { status: "busy", sessionId: "b", name: null } } });
  await openClaudeTab(page); // 4000
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(1, { timeout: 20000 });
  await toggle.getByRole("button", { name: "Terminal" }).click();
  await openClaudeTab(page); // 4001, opened while the Office is hidden
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(3);
  await page.waitForTimeout(500);
  await expect(page.locator(".lbl-agent")).toHaveCount(1);
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(2);
});
