import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

// The Office draws skinned people with three.js: like office-people.spec.ts, this spec needs the real GPU.
const mod = "Meta";

test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] } });
// The people and the scenery are read before the scene shows: allow for that, and more when specs run in parallel.
test.describe.configure({ timeout: 120_000 });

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

test("the Office view shows agents as people, answers a permission prompt in place, and chats with an agent", async ({ page }) => {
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
  // A click on a person in the scene opens that agent's card: each character carries an unseen box that takes clicks.
  await expect(page.locator("#of-loading")).toBeHidden({ timeout: 60000 });
  const at = await page.evaluate(() => {
    const w = (window as any).__walk,
      canvas = document.querySelector("#of-c")!,
      r = canvas.getBoundingClientRect();
    for (const it of w.agents3d) {
      const v = it.ch.g.getWorldPosition(new w.THREE.Vector3()).setY(1).project(w.camera0),
        x = r.left + ((v.x + 1) / 2) * r.width,
        y = r.top + ((1 - v.y) / 2) * r.height;
      if (document.elementFromPoint(x, y) === canvas) return { x, y, name: it.data.name };
    }
    return null;
  });
  expect(at).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect(page.locator("#of-card h3")).toContainText(at!.name);
  // The idle agent's name tag opens its chat: the tab's own terminal, moved into the card, so typing reaches Claude Code.
  const idleTab = (await page.locator(".lbl-agent").allTextContents())[1];
  await page.locator(".lbl-agent").getByText(idleTab, { exact: true }).click();
  await expect(page.locator("#of-card .term .xterm")).toBeVisible();
  await expect(page.locator(".info")).toContainText("claude-opus-5-5");
  await page.keyboard.type("hi");
  await expect
    .poll(async () =>
      (await callsTo(page, "pty_write"))
        .filter((c) => c.args.id === idleId)
        .map((c) => c.args.data)
        .join(""),
    )
    .toContain("hi");
  // The Details tab hands the terminal back; the Chat tab takes it again.
  await page.getByRole("tab", { name: /^Chi tiết/ }).click();
  await expect(page.locator("#of-card .xterm")).toHaveCount(0);
  await page.getByRole("tab", { name: "Chat" }).click();
  await expect(page.locator("#of-card .term .xterm")).toBeVisible();
  // ikeTerm supports Claude Code only, so "Giao việc" offers no other agent.
  await expect(page.locator("#of-aAgent [role=option]")).toHaveText(["Claude Code"]);
  // Back to the terminal: the office stays mounted but hidden.
  await toggle.getByRole("button", { name: "Terminal" }).click();
  await expect(page.locator("[aria-hidden='true']:has(> .office-root)")).toHaveCount(1);
  // The terminal is back in its pane.
  await expect(page.locator("#of-card .xterm")).toHaveCount(0);
  await expect(page.locator(".xterm")).toHaveCount(3);
  await expect(toggle.getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});

test("an agent reply in the Office chat is drawn as markdown, not raw text", async ({ page }) => {
  // A background session has no tab, so its chat is read from the transcript.
  await boot(page, { background: [{ sessionId: "b", pid: 1, cwd: "/tmp/bg", name: "bg", status: "idle" }] } as any);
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

test("a busy Office keeps one render loop, not one more per redraw request", async ({ page }) => {
  // Count frame requests: one loop asks once per frame; leaked loops each ask again, so the count climbs over time.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    (window as any).__rafs = 0;
    window.requestAnimationFrame = (cb) => ((window as any).__rafs++, raf(cb));
  });
  const agents = Object.fromEntries([0, 1, 2, 3].map((i) => [4000 + i, { status: "busy", sessionId: `s${i}`, name: null }]));
  await boot(page, { agents });
  for (let i = 0; i < 4; i++) await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(4, { timeout: 20000 });
  await page.waitForTimeout(8000); // idle chatter and walks ask for redraws while the loop runs
  const perFrame = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        const w = window as any,
          r0 = w.__rafs;
        let frames = 0;
        const count = () => (frames++, frames < 60 ? requestAnimationFrame(count) : done((w.__rafs - r0) / frames));
        requestAnimationFrame(count);
      }),
  );
  expect(perFrame).toBeLessThan(3); // this counter plus the Office loop, with room for the odd one-off request
});

test("with nobody at the Office for a minute, idle agents stop their walks and chatter and the scene stops drawing", async ({ page }) => {
  // Measured in the built app (2026-11-19): idle moments every 3.5 s kept the overview drawing at 30 fps, a quarter of a core.
  const agents = Object.fromEntries([0, 1].map((i) => [4000 + i, { status: "idle", sessionId: `s${i}`, name: null }]));
  await boot(page, { agents });
  for (let i = 0; i < 2; i++) await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(2, { timeout: 20000 });
  const frames = () => page.evaluate(() => (window as any).__walk.frames as number);
  await page.evaluate(() => ((window as any).__walk.WK.input = -1e9)); // the last input was long ago
  // walks under way finish, then nothing new starts: no frame across several idle-moment intervals
  await expect
    .poll(
      async () => {
        const a = await frames();
        await page.waitForTimeout(8000);
        return (await frames()) - a;
      },
      { timeout: 40000, intervals: [0] },
    )
    .toBe(0);
  // any input wakes the Office up again
  await page.locator("#of-c").hover();
  expect(await page.evaluate(() => performance.now() - (window as any).__walk.WK.input)).toBeLessThan(5000);
});

test("in English the walk view, its maps and its checkpoints speak English", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  await boot(page);
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Office" }).click();
  const walk = page.locator("#of-walkview");
  await expect(walk).toHaveText("Walk: off", { timeout: 20000 });
  await expect(page.locator("#of-map [role=option]")).toHaveText(["Row of rooms", "Brick loft", "Open floor"]);
  await walk.click();
  await expect(walk).toHaveText("Walk: on");
  await expect(page.locator("#of-walkhint")).toContainText("walk · Shift run");
  await expect(page.locator("#of-walkhint")).toContainText("Shift+Tab overview");
  await page.locator("canvas").first().focus();
  await page.keyboard.press("t");
  await expect(page.locator("#of-walklist button").first()).toHaveText("1 PM room");
  await page.keyboard.press("n");
  await expect(page.locator("#of-walktoast")).toHaveText("No agent is waiting for you");
});

test("an idle background session in the yard never stops the Office from drawing", async ({ page }) => {
  // Idle moments choose at random. Steer them: skip the yard stroll, then take the coffee walk, which the yard has no spot for.
  await page.addInitScript(() => {
    const real = Math.random.bind(Math);
    let n = 0;
    Math.random = () => {
      const stack = new Error().stack ?? "";
      if (!stack.includes("idleMoment")) return real();
      return /at pick\b/.test(stack) ? 0 : [0.9, 0.1][n++ % 2];
    };
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page, { background: [{ sessionId: "bg1", pid: 5000, cwd: "/repo/app", name: "nightly", status: "idle" }] });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(1, { timeout: 20000 });
  await page.waitForTimeout(5000); // an idle moment comes every 3.5 s
  // A walk to a missing spot throws inside the render loop on every frame, and the Office never draws again.
  expect(errors).toEqual([]);
});

test("in a small window the rail scrolls and every menu opens inside the Office, clickable", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 560 });
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator("#of-map .dd-btn")).toBeVisible({ timeout: 20000 });
  const office = (await page.locator(".office-root").boundingBox())!;
  for (const id of ["map", "aSeason", "aFest"]) {
    await page.locator(`#of-${id} .dd-btn`).click();
    const menu = page.locator(`#of-${id}-menu`);
    const m = (await menu.boundingBox())!;
    expect(m.y).toBeGreaterThanOrEqual(office.y);
    expect(m.y + m.height).toBeLessThanOrEqual(office.y + office.height);
    expect(m.x + m.width).toBeLessThanOrEqual(office.x + office.width);
    await menu.getByRole("option").nth(1).click();
    await expect(menu).toBeHidden();
  }
  // the last chip of the rail is reached by scrolling the rail, and takes a click
  const last = page.locator("#of-help");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(last).toHaveAttribute("aria-expanded", "true");
});
