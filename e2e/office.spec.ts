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
    for (const it of w.agents3d)
      for (const h of [1, 0.6, 1.4]) {
        // a point on the body that no name tag or pin covers
        const v = it.ch.g.getWorldPosition(new w.THREE.Vector3()).setY(h).project(w.camera0),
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

test("every added repo gets a room in Office, even one with no tab open", async ({ page }) => {
  await boot(page, { recent: ["/r/app", "/r/api"] } as any);
  await openClaudeTab(page); // in /r/app only
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-assign").click();
  // the api repo has no tab, yet its worktrees can take an agent
  await expect(page.locator("#of-aWt .dd-label")).toHaveText(["app", "api"]);
  await page.keyboard.press("Escape");
  // a free desk merges with its room: only one unseen box per desk takes clicks
  // (the desks stand once the scenery is in: the first build, while it is read, has none)
  await expect.poll(() => page.evaluate(() => (window as any).__walk.pickable.filter((o: any) => o.userData.free).length)).toBe(3); // app: t1; api: main and t1 (the mock lists the same worktrees for every repo)
  // its empty corner holds a free desk: its sign opens the dialog on that worktree, and an empty task only opens Claude
  await page.locator(".lbl-free").first().click();
  await expect(page.locator("#of-assignDlg")).toBeVisible();
  // centred in the window, not pinned under the title bar's buttons
  const box = (await page.locator("#of-assignDlg").boundingBox())!,
    vp = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThan(2);
  // only the worktrees of the room the desk stands in
  await expect(page.locator("#of-aWt .dd-label")).toHaveText(["app"]);
  const before = (await callsTo(page, "pty_spawn")).length;
  await page.locator("#of-assignDlg button.primary").click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(before + 1);
  expect((await callsTo(page, "pty_spawn")).at(-1)!.args.cwd).toBe("/w/app/t1"); // the free corner, not the one with a tab
});

test("in Office: ⌘K shows the keys and legend on the right, ⌘B hides the left menu, ⌘N opens a new workspace; it opens on the overview", async ({ page }) => {
  await boot(page);
  await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator("#of-hud")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#of-fit")).toHaveAttribute("aria-pressed", "true"); // the overview, not the first room
  const legend = page.locator("#of-legend");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(legend).toBeVisible();
  await expect(legend).toContainText("Phím tắt");
  const l = (await legend.boundingBox())!,
    vp = page.viewportSize()!;
  expect(l.x + l.width).toBeGreaterThan(vp.width - 40); // on the right
  await page.keyboard.press("ControlOrMeta+k");
  await expect(legend).toBeHidden();
  // ⌘B hides the Office's menu and leaves the app's sidebar alone
  const sidebar = await page.locator("aside").first().isVisible();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.locator("#of-hud")).toBeHidden();
  expect(await page.locator("aside").first().isVisible()).toBe(sidebar);
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.locator("#of-hud")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("past 8 repos the Office warns that it gets heavy, and the warning closes", async ({ page }) => {
  await boot(page, { recent: Array.from({ length: 9 }, (_, i) => "/r/repo" + i) } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const warn = page.getByRole("status").filter({ hasText: "Office đang có 9 phòng" });
  await expect(warn).toBeVisible();
  await warn.getByRole("button", { name: "Đóng" }).click();
  await expect(warn).toBeHidden();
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

test("an Office left for two minutes gives its memory back, unless a song is loaded, and comes back when opened", async ({ page }) => {
  // Measured in the built app (2026-11-19): the Office kept about 700 MB after the view was left.
  await page.clock.install();
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await openClaudeTab(page);
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(1, { timeout: 60000 });
  // a song in the player: the scene stays, so the music keeps playing behind the terminal
  await page.evaluate(() => (document.querySelector("#of-ytFrame")!.innerHTML = '<div id="of-ytIframe"></div>'));
  await toggle.getByRole("button", { name: "Terminal" }).click();
  await page.clock.fastForward("03:00");
  await expect(page.locator("#of-c")).toHaveCount(1);
  // no song: two minutes after the view is left, the scene is gone
  await page.evaluate(() => (document.querySelector("#of-ytFrame")!.innerHTML = ""));
  await page.clock.fastForward("03:00");
  await expect(page.locator("#of-c")).toHaveCount(0);
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(1, { timeout: 60000 });
});

test("a hidden Office does not redraw for new tabs, and shows them when it opens again", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null }, 4001: { status: "busy", sessionId: "b", name: null } } });
  await openClaudeTab(page); // 4000
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(1, { timeout: 20000 });
  // the files are in (the build after them would otherwise land while the Office is hidden)
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0 && (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total, null, {
    timeout: 60000,
  });
  await toggle.getByRole("button", { name: "Terminal" }).click();
  await openClaudeTab(page); // 4001, opened while the Office is hidden
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(3);
  await page.waitForTimeout(500);
  await expect(page.locator(".lbl-agent")).toHaveCount(1);
  await toggle.getByRole("button", { name: "Office" }).click();
  await expect(page.locator(".lbl-agent")).toHaveCount(2);
});

test("with nobody at the Office for a minute, a busy agent still types, at 10 frames per second instead of 30", async ({ page }) => {
  // Measured in the built app (2026-11-19): busy agents kept the Office at 30 fps, a quarter of a core, all day long.
  await boot(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null } } });
  await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0 && (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total, null, {
    timeout: 60000,
  });
  const rate = () =>
    page.evaluate(async () => {
      const w = (window as any).__walk,
        f0 = w.frames;
      await new Promise((ok) => setTimeout(ok, 3000));
      return (w.frames - f0) / 3;
    });
  expect(await rate()).toBeGreaterThan(20);
  await page.evaluate(() => ((window as any).__walk.WK.input = -1e9)); // the last input was long ago
  const quiet = await rate();
  expect(quiet).toBeGreaterThan(5); // still moving
  expect(quiet).toBeLessThan(13);
});

test("a new subagent comes in at the lobby door and walks to its seat, instead of appearing there", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0 && (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total, null, {
    timeout: 60000,
  });
  const sub = { id: "x1", agentType: "Explore", description: "look around", background: false, finished: false, lastActivity: Date.now() };
  await setFake(page, { activity: { a: { subagents: [sub], tasks: [] } } } as any);
  // how far the helper is from its seat
  const away = () =>
    page.evaluate(() => {
      const it = (window as any).__walk.agents3d.find((a: any) => a.data.id === "sub:x1");
      return it?.person ? Math.hypot(it.ch.g.position.x, it.ch.g.position.z) : null;
    });
  await expect.poll(away, { timeout: 20000 }).toBeGreaterThan(3); // it has its person, far from its seat: at the door
  await expect.poll(away, { timeout: 60000 }).toBeLessThan(0.01); // and it sits down
});

test("a rebuild of the Office never draws a frame without its people", async ({ page }) => {
  // A new tab or a renamed agent rebuilds the scene; a new character gets its person a few timer turns later.
  // Drawing in between showed the office empty for a few frames: a flash the user saw now and then.
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await openClaudeTab(page); // 4000
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0 && (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total, null, {
    timeout: 60000,
  });
  await page.evaluate(() => {
    const w = (window as any).__walk,
      r = w.renderer,
      draw = r.render.bind(r);
    w.empty = 0;
    r.render = (...a: any[]) => (w.PPL.list.length < w.PPL.total && w.empty++, draw(...a));
  });
  // the agent gets a name while the Office is on screen: a rebuild
  await setFake(page, { agents: { 4000: { status: "idle", sessionId: "a", name: "fix login" } } });
  await expect(page.locator(".lbl-agent")).toHaveText("fix login", { timeout: 20000 });
  await page.waitForFunction(() => (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).__walk.empty)).toBe(0);
});

test("a subagent or task that comes, finishes or goes changes only its own helper, not the world", async ({ page }) => {
  // Each one used to rebuild the whole office: every avatar copied again, its shaders compiled again, a flash.
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await openClaudeTab(page); // 4000
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const settled = () =>
    page.waitForFunction(
      () => {
        const w = (window as any).__walk;
        return w?.PPL.total > 0 && w.PPL.list.length === w.PPL.total && w.PPL.list.every((it: any) => it.person);
      },
      null,
      { timeout: 60000 },
    );
  await settled();
  const state = () =>
    page.evaluate(() => {
      const w = (window as any).__walk,
        main = w.agents3d.find((a: any) => !a.data.helper),
        help = (id: string) => w.agents3d.find((a: any) => a.data.id === "sub:" + id);
      return {
        world: w.world.uuid,
        main: main?.person?.root.uuid,
        x1: help("x1")?.person?.root.uuid,
        x1st: help("x1")?.status,
        helpers: w.agents3d.length - 1,
      };
    });
  const sub = (id: string, finished: boolean) => ({ id, agentType: "Explore", description: id, background: false, finished, lastActivity: Date.now() });
  const subs = (...list: any[]) => setFake(page, { activity: { a: { subagents: list, tasks: [] } } } as any);
  const first = await state();
  // one starts: a helper, a desk and a person join; the world and everyone else stay
  await subs(sub("x1", false));
  await expect(page.locator(".lbl-helper")).toHaveCount(1, { timeout: 20000 });
  await settled();
  const one = await state();
  expect(one.world).toBe(first.world);
  expect(one.main).toBe(first.main);
  // it finishes: only its state changes
  await subs(sub("x1", true));
  await expect.poll(async () => (await state()).x1st, { timeout: 20000 }).toBe("idle");
  // a second one starts, then the first one goes
  await subs(sub("x1", true), sub("x2", false));
  await expect(page.locator(".lbl-helper")).toHaveCount(2, { timeout: 20000 });
  await settled();
  expect((await state()).x1).toBe(one.x1);
  await subs(sub("x2", false));
  await expect(page.locator(".lbl-helper")).toHaveCount(1, { timeout: 20000 });
  const end = await state();
  expect(end.world).toBe(first.world);
  expect(end.main).toBe(first.main);
  expect(end.helpers).toBe(1);
  // more helpers at once take the seats kept for them too
  await subs(sub("x2", false), sub("x3", false), sub("x4", false));
  await expect(page.locator(".lbl-helper")).toHaveCount(3, { timeout: 20000 });
  await settled();
  const busy = await state();
  expect(busy.world).toBe(first.world);
  expect(busy.main).toBe(first.main);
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

test("the Office opens again in the view it was left in, walk view where the player stood", async ({ page }) => {
  const open = async () => {
    await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0); // the app is up
    await openClaudeTab(page);
    await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
    await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0, null, { timeout: 60000 });
  };
  const on = () => page.evaluate(() => (window as any).__walk.WK.on as boolean);
  const pos = () => page.evaluate(() => ({ x: (window as any).__walk.WK.pos.x as number, z: (window as any).__walk.WK.pos.z as number }));
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  // a CEO always starts in the CEO's office (master plan G2): another role comes back where they stood
  await page.evaluate(() => localStorage.setItem("office.role", "lead"));
  await open();
  await page.locator("#of-walkview").click();
  await expect.poll(on).toBe(true);
  const start = await pos();
  // reception starts facing the desk: step back from it, towards the door
  await page.keyboard.down("s");
  await page.waitForTimeout(1200);
  await page.keyboard.up("s");
  await page.waitForTimeout(800); // comes to rest, which keeps the spot
  const left = await pos();
  expect(Math.hypot(left.x - start.x, left.z - start.z)).toBeGreaterThan(1);
  await page.goto("/");
  await open();
  await expect.poll(on).toBe(true);
  const back = await pos();
  expect(Math.hypot(back.x - left.x, back.z - left.z)).toBeLessThan(0.3);
  // left in the overview: the next open is the overview
  await page.keyboard.press("Escape");
  await page.locator("#of-walkview").click();
  await expect.poll(on).toBe(false);
  await page.goto("/");
  await open();
  await page.waitForTimeout(500);
  expect(await on()).toBe(false);
});

test("walk view holds the pointer at once: no cursor, the mouse looks; Esc gives the cursor back", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator("#of-loading")).toBeHidden({ timeout: 60000 });
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  // the window holds the cursor (Tauri's web view has no Pointer Lock), from the click that entered: no click on the scene
  const grabs = async () => (await callsTo(page, "plugin:window|set_cursor_grab")).map((c) => c.args.value);
  await expect.poll(grabs).toEqual([true]);
  expect((await callsTo(page, "plugin:window|set_cursor_visible")).map((c) => c.args.value)).toEqual([false]);
  const scene = (await page.locator("#of-c").boundingBox())!;
  // Esc: the cursor is back and moving it no longer turns the view
  await page.keyboard.press("Escape");
  await expect.poll(grabs).toEqual([true, false]);
  const yaw = () => page.evaluate(() => (window as any).__walk.WK.camYaw as number);
  const y0 = await yaw();
  await page.mouse.move(scene.x + scene.width / 2, scene.y + scene.height / 2);
  await page.mouse.move(scene.x + scene.width / 2 + 150, scene.y + scene.height / 2, { steps: 6 });
  await page.waitForTimeout(300);
  expect(await yaw()).toBe(y0);
  // M hides and shows the minimap
  await page.locator("#of-c").focus();
  await page.keyboard.press("m");
  await expect(page.locator("#of-walkmapbox")).toBeHidden();
  await page.keyboard.press("m");
  await expect(page.locator("#of-walkmapbox")).toBeVisible();
});

test("in walk view, moving the mouse over the scene looks around without a click, and the edges keep turning", async ({ page }) => {
  // where the pointer cannot be held, moving the mouse over the scene still looks
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } }, noGrab: true } as any);
  await openClaudeTab(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator("#of-loading")).toBeHidden({ timeout: 60000 });
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.on)).toBe(true);
  const yaw = () => page.evaluate(() => (window as any).__walk.WK.camYaw as number);
  const box = (await page.locator("#of-c").boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  const y0 = await yaw();
  await page.mouse.move(mid.x + 120, mid.y, { steps: 6 }); // no button pressed
  // the look eases in over a few frames
  await expect.poll(yaw, { timeout: 3000 }).toBeLessThan(y0 - 0.1);
  // at the right edge the view keeps turning while the mouse rests there
  await page.mouse.move(box.x + box.width - 4, mid.y, { steps: 6 });
  const y2 = await yaw();
  await page.waitForTimeout(600);
  expect(await yaw()).toBeLessThan(y2 - 0.3);
  // off the edge it stops
  await page.mouse.move(mid.x, mid.y, { steps: 6 });
  await page.waitForTimeout(300); // the look eases out over a few frames
  const y3 = await yaw();
  await page.waitForTimeout(400);
  expect(Math.abs((await yaw()) - y3)).toBeLessThan(0.01);
  // the sensitivity slider: twice as sensitive turns twice as far for the same move, and is remembered
  const turn = async () => {
    const a = await yaw();
    await page.mouse.move(mid.x + 100, mid.y, { steps: 5 });
    await page.waitForTimeout(400);
    const b = await yaw();
    await page.mouse.move(mid.x, mid.y, { steps: 5 });
    await page.waitForTimeout(400);
    return a - b;
  };
  const sens = page.getByRole("slider", { name: "Độ nhạy chuột" });
  await sens.fill("1");
  const one = await turn();
  await sens.fill("2");
  const two = await turn();
  expect(two / one).toBeGreaterThan(1.6);
  expect(two / one).toBeLessThan(2.4);
  expect(await page.evaluate(() => localStorage.getItem("office.lookSens"))).toBe("2");
});

test("in English the walk view, its maps and its checkpoints speak English", async ({ page }) => {
  await page.addInitScript(async () => {
    localStorage.setItem("iketerm.lang", "en");
    localStorage.setItem("office.maps", JSON.stringify((await import("/src/office/scene.js")).OFFICE_MAPS.map((m: string[]) => m[0])));
  });
  await boot(page);
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Office" }).click();
  const walk = page.locator("#of-walkview");
  await expect(walk).toHaveText("Walk: off", { timeout: 20000 });
  // one map: the settings name it in English but offer no choice (master plan H1)
  await expect(page.locator("#of-map [role=option]")).toHaveText(["G1 · Company"]);
  await expect(page.locator("#of-map")).toBeHidden();
  await walk.click();
  await expect(walk).toHaveText("Walk: on");
  await page.locator("canvas").first().focus();
  await page.keyboard.press("t");
  await expect(page.locator("#of-walklist button").first()).toHaveText("1 CEO office");
  await page.keyboard.press("n");
  await expect(page.locator("#of-walktoast")).toHaveText("No agent is waiting for you");
});

test("the Office menu offers only the maps chosen in Settings, the company office when none is", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const options = page.locator("#of-map [role=option]");
  await expect(options).toHaveText(["G1 · Công ty"], { timeout: 20000 });
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Asset Office" }).click();
  const maps = settings.getByRole("region", { name: "Bản đồ" });
  await expect(maps.getByText(/Chưa chọn bản đồ nào/)).toBeVisible({ timeout: 60_000 });
  await maps.getByRole("button", { name: "Dùng Công ty" }).click();
  // the chosen maps are a group of their own, first
  await expect(maps.locator("h4").first()).toHaveText(/^Đang dùng 1/);
  await expect(maps.getByRole("group", { name: "Đang dùng" }).locator("code")).toHaveText(["G1"]);
  await expect(maps.getByRole("button", { name: "Dùng Công ty" })).toHaveAttribute("aria-pressed", "true");
  await expect(maps.getByText(/Chưa chọn bản đồ nào/)).toBeHidden();
  await page.reload();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(options).toHaveText(["G1 · Công ty"], { timeout: 20000 });
  expect(await page.evaluate(() => (window as any).__walk.WK.map)).toBe("company");
  await expect(page.locator("#of-map")).toBeHidden(); // one map: nothing to choose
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

test("in a small window the settings and every menu in them open inside the Office, clickable", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 560 });
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-gear").click({ timeout: 20000 });
  await expect(page.locator("#of-aSeason .dd-btn")).toBeVisible();
  const office = (await page.locator(".office-root").boundingBox())!;
  for (const id of ["role", "aSeason", "aFest"]) {
    await page.locator(`#of-${id} .dd-btn`).click();
    const menu = page.locator(`#of-${id}-menu`);
    const m = (await menu.boundingBox())!;
    expect(m.y).toBeGreaterThanOrEqual(office.y);
    expect(m.y + m.height).toBeLessThanOrEqual(office.y + office.height);
    expect(m.x + m.width).toBeLessThanOrEqual(office.x + office.width);
    await menu.getByRole("option").last().click();
    await expect(menu).toBeHidden();
  }
  // the last item of the settings is reached by scrolling them, and takes a click
  const last = page.locator("#of-help");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(last).toHaveAttribute("aria-expanded", "true");
});

test("the Office shows virtual revenue from the agents' commits and PRs", async ({ page }) => {
  await boot(page, {
    exec: {
      "^git log": "a1\x1ffix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n\x1eb2\x1fby hand\n\x1e",
      "^git remote get-url": "git@github.com:me/app.git",
      "^gh pr list": [
        { number: 1, state: "MERGED", body: "🤖 Generated with [Claude Code](https://claude.com/claude-code)" },
        { number: 2, state: "OPEN", body: "by hand" },
      ],
    },
  });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  // 1 commit × 1,000 + 1 PR × 5,000 + 1 merged × 10,000
  const chip = page.locator("#of-money");
  // no usage in the mock: no AI cost; nothing bought from the shop, so the wallet is the whole profit
  await expect(chip).toHaveText("Doanh thu ảo $16,000 · Lãi $16,000 · Ví $16,000", { timeout: 20000 });
  await expect(chip).toHaveAttribute("title", /1 commit .* 1 PR\/MR mở .* 1 đã merge/);
});

test("walk view: the camera flies in from the overview, and P hides every overlay for a photo", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const walk = page.locator("#of-walkview");
  await expect(walk).toHaveText("Đi bộ: tắt", { timeout: 20000 });
  await walk.click();
  // the fly-in ends within its 1.5 s and leaves nothing pending
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.intro), { timeout: 5000 }).toBe(0);
  await page.locator("canvas").first().focus();
  await page.keyboard.press("p");
  await expect(page.locator("#of-hud")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator("#of-hud")).toBeVisible();
});

test("walk view: dust in the sun, steam over mugs, rain on the windows, swaying leaves", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("office.ambience", JSON.stringify({ season: "summer", weather: "rain", time: "noon", festival: "none" })),
  );
  await boot(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null } } });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-walkview").click();
  // the agent's desk has a mug with steam; rain is on the glass
  await expect.poll(() => page.evaluate(() => (window as any).__walk.post.parts.steam.all?.length ?? 0), { timeout: 20000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__walk.post.parts.PART.rain.value)).toBe(1);
  // the potted plants' leaves sway
  await expect
    .poll(() =>
      page.evaluate(() => {
        let n = 0;
        (window as any).__walk.world.traverse((o: any) => o.isMesh && [o.material].flat().some((m: any) => m?.userData.sway) && n++);
        return n;
      }),
    )
    .toBeGreaterThan(0);
});

test("people blink, and turn their heads to the player who stands near", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.PPL.list.some((it: any) => it.person?.face), null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  // stand 2 m from the agent
  await page.evaluate(() => {
    const w = (window as any).__walk,
      it = w.PPL.list.find((x: any) => x.person?.face),
      at = it.person.face.head.getWorldPosition(w.WK.pos.clone());
    w.WK.pos.set(at.x + 2, 0, at.z);
    w.WK.until = performance.now() + 3000;
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).__walk.PPL.list.find((x: any) => x.person?.face).person.face.look), { timeout: 5000 })
    .toBeGreaterThan(0.5);
});

test("walk view has a soundscape behind the sound switch: room tone, footsteps, keyboards", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null } } });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-walkview").click();
  await page.locator("#of-c").click(); // a gesture lets audio start
  await page.keyboard.down("w");
  await expect.poll(() => page.evaluate(() => !!(window as any).__walk.post.sound.live), { timeout: 10000 }).toBe(true);
  await page.keyboard.up("w");
  // a busy agent's keyboard: clear with nothing between, dull through a wall or glass. The player stands a metre from the
  // agent, then on the far side of the nearest tall solid (a wall, a glass partition) within reach.
  const hits = (where: "near" | "behind") =>
    page.evaluate((w) => {
      const W = (window as any).__walk, WK = W.WK, it = W.PPL.list.find((x: any) => x.status === "busy" && x.group);
      const a = it.group.getWorldPosition(new W.camera0.position.constructor());
      if (w === "near") (WK.pos.x = a.x + 1), (WK.pos.z = a.z);
      else {
        // the tall solid nearest the agent; the player goes 1.5 m past it on the line from the agent
        const s = WK.solids.filter((s: any) => s.tall).map((s: any) => ({ s, cx: (s.x0 + s.x1) / 2, cz: (s.z0 + s.z1) / 2 }))
          .sort((p: any, q: any) => Math.hypot(p.cx - a.x, p.cz - a.z) - Math.hypot(q.cx - a.x, q.cz - a.z))[0];
        const d = Math.hypot(s.cx - a.x, s.cz - a.z);
        WK.pos.x = s.cx + ((s.cx - a.x) / d) * 1.5;
        WK.pos.z = s.cz + ((s.cz - a.z) / d) * 1.5;
      }
      W.post.sound.hits = { open: 0, muffled: 0 };
      return 0;
    }, where);
  const count = () => page.evaluate(() => (window as any).__walk.post.sound.hits);
  await hits("near");
  await expect.poll(async () => (await count()).open, { timeout: 10000 }).toBeGreaterThan(0);
  expect((await count()).muffled).toBe(0);
  await hits("behind");
  await expect.poll(async () => (await count()).muffled, { timeout: 10000 }).toBeGreaterThan(0);
  // the sound switch stops it
  await page.locator("#of-gear").click(); // the sound switch is in the settings (⚙)
  await page.locator("#of-sound").click();
  await page.keyboard.down("w");
  await expect.poll(() => page.evaluate(() => !!(window as any).__walk.post.sound.live), { timeout: 10000 }).toBe(false);
  await page.keyboard.up("w");
});

test("walk view: a run builds up through a jog, and Space jumps", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-walkview").click();
  await page.locator("#of-c").focus();
  await page.keyboard.down("Shift");
  await page.keyboard.down("w");
  await page.waitForTimeout(400);
  const early = await page.evaluate(() => (window as any).__walk.WK.runK);
  await page.waitForTimeout(900);
  expect(early).toBeLessThan(0.8); // still a jog
  expect(await page.evaluate(() => (window as any).__walk.WK.runK)).toBe(1);
  await page.keyboard.up("w");
  await page.keyboard.up("Shift");
  await page.keyboard.down(" ");
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.hop ?? 0)).toBeGreaterThan(0.1);
  await page.keyboard.up(" ");
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.hop ?? 0)).toBe(0);
});

test("walk view: V switches to first person and back", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-walkview").click();
  await page.locator("#of-c").focus();
  await page.keyboard.press("v");
  await page.keyboard.down("w");
  // the camera comes to the head and the body is hidden
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.cur)).toBeLessThan(0.2);
  await page.keyboard.up("w");
  expect(await page.evaluate(() => (window as any).__walk.rig?.g.visible)).toBe(false);
  await page.keyboard.press("v");
  await page.keyboard.down("w");
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.cur)).toBeGreaterThan(0.8);
  await page.keyboard.up("w");
});

test("the agent card lists its runs from the transcript, and runs the newest again", async ({ page }) => {
  const run = (id: string, prompt: string, out: number) => ({
    id,
    prompt,
    started: new Date().toISOString(),
    last: new Date().toISOString(),
    outputTokens: out,
    inputTokens: 100,
    tools: 2,
  });
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "a", name: null } },
    digest: {
      a: {
        model: "claude-opus-5-5",
        effort: null,
        contextUsed: 1000,
        started: Date.now(),
        lastActivity: Date.now(),
        messages: [],
        runs: [run("u1", "fix the build", 1200), run("u2", "now the docs", 3400)],
      },
    },
  } as any);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator(".lbl-agent").first().click();
  const runs = page.locator("#of-card .runs li");
  await expect(runs).toHaveCount(2, { timeout: 20000 });
  await expect(runs.first()).toContainText("now the docs"); // newest first
  await expect(runs.first()).toContainText("3k token ra");
  await runs.first().getByRole("button", { name: "Chạy lại" }).click();
  await expect.poll(async () => (await callsTo(page, "pty_write")).some((c) => String(c.args.data).includes("now the docs"))).toBe(true);
});

test("assigning with a plan first: the card offers Approve once the plan waits, and sends the approval", async ({ page }) => {
  const plan = "Lập kế hoạch trước: phân tích yêu cầu, chia việc, nêu rủi ro, rồi dừng lại chờ tôi duyệt. Chưa sửa file nào.\n\nadd a login page";
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "a", name: null } },
    digest: {
      a: {
        model: null,
        effort: null,
        contextUsed: null,
        started: null,
        lastActivity: null,
        messages: [],
        runs: [{ id: "u1", prompt: plan, started: new Date().toISOString(), last: new Date().toISOString(), outputTokens: 900, inputTokens: 10, tools: 0 }],
      },
    },
  } as any);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator(".lbl-agent").first().click();
  const approve = page.locator("#of-card").getByRole("button", { name: "Duyệt kế hoạch" });
  await expect(approve).toBeVisible({ timeout: 20000 });
  await approve.click();
  await expect.poll(async () => (await callsTo(page, "pty_write")).some((c) => String(c.args.data).includes("Duyệt kế hoạch. Bắt đầu"))).toBe(true);
  // the assign dialog asks for a plan first by default
  await page.keyboard.press("Escape");
  await page.locator("#of-assign").click();
  await expect(page.locator("#of-aPlan")).toBeChecked();
});

test("a stuck agent opens an incident; Run again interrupts it and queues its newest prompt", async ({ page }) => {
  const run = {
    id: "u1",
    prompt: "migrate the db",
    started: new Date().toISOString(),
    last: new Date().toISOString(),
    outputTokens: 10,
    inputTokens: 10,
    tools: 1,
  };
  await boot(page, {
    // busy, but its transcript has not moved for 20 minutes: stuck
    agents: { 4000: { status: "busy", sessionId: "a", name: null, lastActivity: Date.now() - 20 * 60_000 } },
    digest: { a: { model: null, effort: null, contextUsed: null, started: null, lastActivity: null, messages: [], runs: [run] } },
  } as any);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const chip = page.locator("#of-incidents");
  await expect(chip).toHaveText("Sự cố 1");
  await chip.click();
  await page.locator("#of-incList").getByRole("button", { name: "Chạy lại" }).click();
  // the stuck turn is interrupted (Esc); the prompt waits in the queue until the agent is idle
  await expect.poll(async () => (await callsTo(page, "pty_write")).some((c) => c.args.data === "\x1b")).toBe(true);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("office.incidents")))!)[0].log.map((l: string[]) => l[1])).toEqual(["retry"]);
});

test("an agent's work is reviewed and approved as a delivery from its card", async ({ page }) => {
  const run = {
    id: "u1",
    prompt: "add the login page",
    started: new Date().toISOString(),
    last: new Date().toISOString(),
    outputTokens: 10,
    inputTokens: 10,
    tools: 1,
  };
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "a", name: null } },
    digest: { a: { model: null, effort: null, contextUsed: null, started: null, lastActivity: null, messages: [], runs: [run] } },
    exec: { "^git rev-parse": "abc1234", "^git branch --show-current": "feat/login" },
  } as any);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator(".lbl-agent").first().click();
  await page.locator("#of-card").getByRole("button", { name: "Duyệt bàn giao" }).click();
  await expect(page.locator("#of-card .deliver")).toContainText("Đã duyệt bàn giao abc1234");
  const d = JSON.parse((await page.evaluate(() => localStorage.getItem("office.deliveries")))!)[0];
  expect([d.commit, d.branch, d.prompt]).toEqual(["abc1234", "feat/login", "add the login page"]);
  // the agent's desk gets a gold cup
  await expect
    .poll(() =>
      page.evaluate(() => {
        let n = 0;
        (window as any).__walk.world.traverse((o: any) => o.isMesh && o.material?.color?.getHex?.() === 0xd4a62a && n++);
        return n;
      }),
    )
    .toBeGreaterThan(0);
  // Review changes opens the tab with its Changes panel
  await page.locator("#of-card").getByRole("button", { name: "Xem thay đổi" }).click();
  await expect(page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});

test("the org chart lists departments, teams and employees with their state", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null } } });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-quick").click(); // organisation, shop and environment are in Quick access
  await page.locator("#of-org").click();
  const box = page.locator("#of-orgBox");
  await expect(box).toContainText("phòng ban", { timeout: 20000 });
  await expect(box).toContainText("trưởng nhóm");
  await expect(box).toContainText("đang làm");
  // each project's client starts at 70% satisfaction
  await expect(box).toContainText("khách hàng hài lòng 70%");
});

test("missions complete on real actions; the company level opens more of the office", async ({ page }) => {
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "a", name: null } },
    // one agent commit: $1,000 of virtual revenue, level 1
    exec: { "^git log": "a1\x1ffix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n\x1e", "^git remote get-url": "git@github.com:me/app.git" },
  });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  const chip = page.locator("#of-missions");
  await expect(chip).toHaveText("Nhiệm vụ 1/3 · Cấp 1", { timeout: 20000 }); // the first agent is open
  await chip.click();
  await expect(page.locator("#of-missionBox")).toContainText("Cấp sau mở War Room khi doanh thu ảo đạt $50,000");
  // the war room needs $50,000: its glass door is shut and it is no checkpoint
  const war = () =>
    page.evaluate(() => {
      const w = (window as any).__walk;
      let shut = false;
      w.scene.traverse((o: any) => o.userData.lock === "war" && (shut = o.visible));
      return { shut, checkpoint: w.walkCheckpoints().some((c: any) => c.name === "War Room") };
    });
  await expect.poll(war).toEqual({ shut: true, checkpoint: false });
  await expect(page.locator("#of-clock")).not.toBeEmpty();
});

test("a company event gathers the idle agents of each room, and never the busy ones", async ({ page }) => {
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null }, 4001: { status: "busy", sessionId: "b", name: null } } });
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Meta+t");
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.agents3d?.filter((i: any) => !i.data.helper).length === 2, null, { timeout: 60000 });
  // one idle agent walks to the standup; the busy one stays at its desk
  expect(await page.evaluate(() => (window as any).__walk.officeEvent("standup"))).toBe(1);
});

test("the company office: E at the CEO's computer opens the missions, at the furniture store the shop, at the meeting table a meeting", async ({ page }) => {
  test.setTimeout(200000);
  await boot(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  // the scenery is in: while it is read the canvas is hidden and cannot take the keys
  await page.waitForFunction(() => (window as any).__walk?.PPL.total > 0 && (window as any).__walk.PPL.list.length === (window as any).__walk.PPL.total, null, {
    timeout: 60000,
  });
  await page.locator("#of-walkview").click();
  /** Stands the player `dz` m from the spot `act` along z and waits for its prompt. */
  const near = async (act: string, text: string, dz = 1.2) => {
    await page.evaluate(
      ([a, d]) => {
        const w = (window as any).__walk,
          o = w.pickable.find((p: any) => p.userData.spot?.act === a),
          at = o.getWorldPosition(w.WK.pos.clone());
        w.WK.pos.set(at.x, 0, at.z + d);
        w.WK.until = performance.now() + 3000;
      },
      [act, dz] as const,
    );
    await expect(page.locator("#of-walkprompt")).toContainText(text, { timeout: 5000 });
  };
  await near("ceo", "Máy tính CEO");
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  await expect(page.locator("#of-missionBox")).toBeVisible();
  await expect(page.locator("#of-missionBox")).toContainText("Công ty cấp");
  // across the street (the door faces the road): the furniture store
  await near("shop", "Cửa hàng nội thất", -1.2);
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  await expect(page.locator("#of-shopBox")).toBeVisible();
  // the idle agent walks to the meeting room and says its line there; out on an errand of its own when E is pressed,
  // it comes when the errand is over (life/events.js): one press is enough
  const where = () =>
    page.evaluate(() => {
      const w = (window as any).__walk,
        p = w.agents3d.find((i: any) => !i.data.helper).ch.g.getWorldPosition(new w.THREE.Vector3());
      return w.WK.zones.find((z: any) => p.x >= z.x0 && p.x <= z.x1 && p.z >= z.z0 && p.z <= z.z1)?.name;
    });
  await near("meet", "Họp ngay");
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  // in the meeting room (an errand may run 40 s, the walk from the far room about 18 s), and speaking there
  await expect.poll(where, { timeout: 90000 }).toBe("Phòng họp");
  await expect(page.locator(".lbl-say")).toBeVisible({ timeout: 20000 });
  expect(await where()).toBe("Phòng họp");
});

test("the shop sells decorations for the virtual profit; what is bought stands in the office and stays", async ({ page }) => {
  const log = ["a1", "b2", "c3"].map((h) => `${h}\x1ffix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n\x1e`).join("");
  await boot(page, {
    agents: { 4000: { status: "idle", sessionId: "a", name: null } },
    // three agent commits: $3,000 of virtual revenue, no AI cost in the mock
    exec: { "^git log": log, "^git remote get-url": "git@github.com:me/app.git" },
  });
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await expect(page.locator("#of-money")).toContainText("Ví $3,000", { timeout: 20000 });
  await page.locator("#of-quick").click();
  await page.locator("#of-shop").click();
  const box = page.locator("#of-shopBox");
  await expect(box).toContainText("Ví $3,000");
  // more than the wallet holds: not for sale yet
  await expect(box.locator("[data-buy=aquarium]")).toBeDisabled();
  await box.locator("[data-buy=plants]").click();
  await expect(page.locator("#of-money")).toContainText("Ví $1,000");
  await expect(box.locator("[data-buy=plants]")).toHaveText("Đã có");
  const placed = () => page.evaluate(() => (window as any).__walk.world.children.filter((o: any) => o.userData.decor === "plants").length);
  await expect.poll(placed).toBe(2); // both sides of the door
  await page.reload();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.world, null, { timeout: 60000 });
  await expect.poll(placed, { timeout: 20000 }).toBe(2);
});

test("the player card opens the character screen: roles, outfits on the player who turns to the camera, a portrait on the card", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  const wk = () => page.evaluate(() => { const k = (window as any).__walk.WK; return { on: k.on as boolean, pm: k.pm as string, role: k.role as string, turned: Math.abs(Math.cos(k.yaw - k.camYaw) - 1) < 1e-6 }; });
  await page.locator("#of-player-card").click();
  const box = page.locator("#of-charBox");
  await expect(box).toBeVisible();
  await expect(box.getByRole("radio")).toHaveCount(6 + 40); // six roles, every outfit
  // walk view comes on, and the player faces the camera
  await expect.poll(async () => { const s = await wk(); return s.on && s.turned; }, { timeout: 15000 }).toBe(true);
  await box.getByRole("radio", { name: /Tech Lead/ }).click();
  await expect(page.locator("#of-prole")).toHaveText("Tech Lead");
  await box.getByRole("radio", { name: "hoodie", exact: true }).click();
  await expect.poll(async () => (await wk()).pm).toBe("Male_Adult_04");
  await expect(box.getByRole("radio", { name: "hoodie", exact: true })).toHaveAttribute("aria-checked", "true");
  // the card's face is a picture of the person
  await expect.poll(() => page.evaluate(() => (document.querySelector("#of-face") as HTMLElement).style.backgroundImage.startsWith('url("data:image/jpeg')), { timeout: 30000 }).toBe(true);
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  expect((await wk()).turned).toBe(false); // facing the way they did
});

test("the cafeteria's music wall: E mounts the player on the wall before the camera, the speakers set the volume, a chip takes it back", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => localStorage.setItem("office.musicList", JSON.stringify([{ link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Bài thử" }])));
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  await page.waitForFunction(() => (window as any).__walk.WK.placed && !(window as any).__walk.WK.intro);
  // stand by the wall: E is offered there
  await page.evaluate(() => { const k = (window as any).__walk.WK, W = k.musicWall; k.pos.set(W.x + 0.5, 0, W.z + 1.5); k.until = performance.now() + 30000; });
  await expect(page.locator("#of-walkprompt")).toContainText("Tường nhạc");
  await page.keyboard.press("e");
  const player = page.locator("#of-player");
  await expect(player).toHaveClass(/wall/);
  await expect(player).toBeVisible();
  // laid over the wall's screen by a transform; the player stands before it, looking at it
  await expect.poll(() => player.evaluate((el) => (el as HTMLElement).style.transform.startsWith("matrix3d("))).toBe(true);
  const box = await player.boundingBox();
  expect(box!.x).toBeGreaterThan(100);
  expect(box!.width).toBeGreaterThan(300);
  expect(await page.evaluate(() => (window as any).__walk.WK.fp)).toBe(true);
  // the chip says what plays; under a speaker the volume is high, farther off lower, on the street nothing
  await expect(page.locator("#of-nowchip")).toContainText("Bài thử");
  const vol = () => page.evaluate(() => (window as any).__walk.WK.musicVol as number);
  await expect.poll(vol).toBeGreaterThan(80);
  await page.keyboard.press("Escape"); // the camera goes back; the player stays on the wall
  await expect(player).toHaveClass(/wall/);
  await page.evaluate(() => { const k = (window as any).__walk.WK; k.pos.set(k.pos.x, 0, k.pos.z + 400); k.until = performance.now() + 30000; });
  await expect.poll(vol, { timeout: 15000 }).toBe(0);
  await expect(player).toBeHidden(); // out of sight of the wall it only plays
  await page.locator("#of-nowchip").click();
  await expect(player).not.toHaveClass(/wall/);
  await expect(player).toBeVisible();
  await expect(page.locator("#of-nowchip")).toBeHidden();
});

test("the player sits on a seat, sits and lies on the ground, jumps and waves; in the street E rides a scooter, which does not enter the office", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  await page.waitForFunction(() => (window as any).__walk.city()?.group && (window as any).__walk.WK.placed && !(window as any).__walk.WK.intro, null, { timeout: 60000 });
  const wk = () => page.evaluate(() => { const k = (window as any).__walk.WK; return { pose: k.pose?.kind ?? null, ride: !!k.ride, x: k.pos.x as number, z: k.pos.z as number, speed: k.speed as number, clip: (window as any).__walk.rig?.human?.cur as string }; });
  const prompt = page.locator("#of-walkprompt");
  // a sofa's seat in reach: F sits on it, facing its front; F again stands where the player stood
  const seat = await page.evaluate(() => { const k = (window as any).__walk.WK, s = k.seats.list.find((q: any) => q.h === 0.42); k.pos.set(s.x + Math.sin(s.ry) * 1.2, 0, s.z + Math.cos(s.ry) * 1.2); k.until = performance.now() + 30000; return { x: s.x as number, z: s.z as number }; });
  await expect(prompt).toContainText("Ngồi xuống");
  await page.locator("#of-c").focus();
  await page.keyboard.press("f");
  await expect.poll(wk).toMatchObject({ pose: "sit", clip: "sit_chair_idle_neutral_01" });
  expect(Math.hypot((await wk()).x - seat.x, (await wk()).z - seat.z)).toBeLessThan(0.05);
  await expect(prompt).toContainText("Đứng dậy");
  await page.keyboard.press("f");
  await expect.poll(async () => (await wk()).pose).toBe(null);
  expect(Math.hypot((await wk()).x - seat.x, (await wk()).z - seat.z)).toBeGreaterThan(0.6);
  // no seat near: C squats; a movement key stands the player up
  await page.evaluate(() => { const k = (window as any).__walk.WK, z = k.zones.find((q: any) => q.name === "Lối đi"); k.pos.set(z.x0 + 6, 0, 1); k.until = performance.now() + 30000; });
  await page.waitForTimeout(400);
  await page.keyboard.press("c");
  await expect.poll(wk).toMatchObject({ pose: "floor", clip: "sit_floor_idle" }); // down, then sitting
  // X from there lies down; X again gets up, and nothing moves the player until they stand
  await page.keyboard.press("x");
  await expect.poll(wk).toMatchObject({ pose: "lie", clip: "lie_idle" });
  await page.keyboard.press("x");
  await expect.poll(wk).toMatchObject({ pose: "up", clip: "lie_up" });
  await expect.poll(async () => (await wk()).pose).toBe(null);
  await page.keyboard.press("c");
  await expect.poll(wk).toMatchObject({ pose: "floor" });
  await page.keyboard.down("w"); // held over a frame: the walk reads the keys once a frame
  await expect.poll(async () => (await wk()).pose).toBe(null);
  await page.keyboard.up("w");
  await page.waitForTimeout(600);
  await page.keyboard.press("g");
  await expect.poll(wk).toMatchObject({ pose: "wave", clip: "wave_01" });
  await expect.poll(async () => (await wk()).pose, { timeout: 10000 }).toBe(null); // and back to standing by itself
  // Space: in the air the body is in the jump's pose
  await page.keyboard.down(" ");
  await expect.poll(async () => (await wk()).clip).toBe("jump_loop");
  await page.keyboard.up(" ");
  // out in the street, by the player's own scooter: E gets on, W rides, E gets off
  const street = await page.evaluate(() => { const k = (window as any).__walk.WK, s = k.zones.find((z: any) => z.name === "Khu phố"); k.pos.set(2.2, 0, s.z0 + 2.4); k.until = performance.now() + 30000; return s.z0 as number; });
  await expect(prompt).toContainText("Lái xe máy", { timeout: 15000 });
  await page.keyboard.press("f");
  await expect.poll(wk).toMatchObject({ ride: true, clip: "ride" });
  // the hands are out on the grips, before the body, not on the thighs
  await expect.poll(() => page.evaluate(() => { const w = (window as any).__walk, r = w.rig.g; return ["L", "R"].map((s) => r.parent.worldToLocal(r.getObjectByName(`Bip01_${s}_Hand`).getWorldPosition(new (w.WK.pos.constructor)())).z > 0.2).join(); })).toBe("true,true");
  // a ridden scooter stops at the office's front: put before the door facing in, it does not get in
  await page.evaluate(([z0]) => { const k = (window as any).__walk.WK; k.pos.set(0, 0, (z0 as number) + 1.5); k.yaw = Math.PI; }, [street]);
  await page.keyboard.down("w");
  await page.waitForTimeout(2500);
  await page.keyboard.up("w");
  expect((await wk()).z).toBeGreaterThan(street - 0.5);
  // along the street it gets up to speed
  await page.evaluate(([z0]) => { const k = (window as any).__walk.WK; k.pos.set(-12, 0, (z0 as number) + 9); k.yaw = Math.PI / 2; k.ride.v = 0; }, [street]);
  const x0 = (await wk()).x;
  await page.keyboard.down("w");
  await page.waitForTimeout(3000);
  expect((await wk()).speed).toBeGreaterThan(8);
  await page.keyboard.up("w");
  expect((await wk()).x - x0).toBeGreaterThan(12);
  await expect(prompt).toContainText("km/h");
  await page.keyboard.press("f");
  await expect.poll(wk).toMatchObject({ ride: false, clip: "idle_neutral_01" });
  // free fly is Ctrl+F now
  await page.keyboard.press("Control+f");
  expect(await page.evaluate(() => (window as any).__walk.WK.fly)).toBe(true);
  await page.keyboard.press("Control+f");
  await expect.poll(() => page.evaluate(() => (window as any).__walk.WK.fly)).toBe(false); // landing fades over a moment
  await expect(prompt).toContainText("Lái xe máy"); // the scooter stays where it was left
});

test.describe("a dense display", () => {
  test.use({ deviceScaleFactor: 2 });
  test("slow frames first take walk view to one pixel per point with its effects kept, then to the plain scene", async ({ page }) => {
    await boot(page, { systemMemory: { totalBytes: 16 * 1024 ** 3, freePercent: 40 } });
    await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
    await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
    await page.locator("#of-walkview").click();
    const state = () => page.evaluate(() => { const w = (window as any).__walk; return { level: w.WK.q.level, thin: !!w.WK.q.thin, pr: w.renderer.getPixelRatio() }; });
    // long frames, as the quality steps read them (walk.js): the average is pushed far over the limit
    const slow = () => page.evaluate(() => { const w = (window as any).__walk; Object.assign(w.WK.q, { ema: 1e7, grace: 0, wait: 1e12 }); w.WK.until = performance.now() + 5000; });
    await page.evaluate(() => { const q = (window as any).__walk.WK.q; q.level = 0; q.thin = false; });
    // Every state the view passes through is noted: on a machine busy with a long run of specs the frames are slow in
    // earnest, and the next step down can follow by itself before a poll has read this one.
    await page.evaluate(() => {
      const w = window as any;
      w.__seen = [];
      setInterval(() => {
        const s = `${w.__walk.WK.q.level},${!!w.__walk.WK.q.thin},${w.__walk.renderer.getPixelRatio()}`;
        if (w.__seen.at(-1) !== s) w.__seen.push(s);
      }, 30);
    });
    const seen = () => page.evaluate(() => (window as any).__seen as string[]);
    const until = async (want: string) => {
      await expect.poll(async () => { const l = await seen(); if (!l.includes(want)) await slow(); return l; }, { timeout: 30000, intervals: [2500] }).toContain(want);
    };
    await until("0,true,1");
    await until("1,true,2");
    const l = await seen();
    expect(l.indexOf("0,true,1")).toBeLessThan(l.indexOf("1,true,2")); // thin first, then the plain scene
  });
});

test("an 8 GB machine keeps the Office at quality level 1, without post-processing buffers", async ({ page }) => {
  await boot(page, { systemMemory: { totalBytes: 8 * 1024 ** 3, freePercent: 40 } });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.q.floor === 1, null, { timeout: 60000 });
  const r = await page.evaluate(() => ({ level: (window as any).__walk.WK.q.level, ao: (window as any).__walk.post.ao.normalRenderTarget.width }));
  expect(r).toEqual({ level: 1, ao: 1 });
  // and smaller textures: the floors' and walls' 1k photographs (the repeated ones, anisotropy 8) start one mip level
  // down, at 512
  const widest = () =>
    page.evaluate(() => {
      let w = 0;
      (window as any).__walk.scene.traverse((o: any) =>
        [o.material].flat().forEach((m: any) => m?.map?.isCompressedTexture && m.map.anisotropy === 8 && (w = Math.max(w, m.map.image.width))),
      );
      return w;
    });
  await expect.poll(widest, { timeout: 60000 }).toBe(512);
});

test("a 16 GB machine starts the Office at quality level 0 with its post-processing buffers", async ({ page }) => {
  await boot(page, { systemMemory: { totalBytes: 16 * 1024 ** 3, freePercent: 40 } });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.q.floor === 0, null, { timeout: 60000 });
  const r = await page.evaluate(() => ({ level: (window as any).__walk.WK.q.level, ao: (window as any).__walk.post.ao.normalRenderTarget.width }));
  expect(r.level).toBe(0);
  expect(r.ao).toBeGreaterThan(100);
  // the floors' and walls' photographs at 2k (master plan A4.2)
  const widest = () =>
    page.evaluate(() => {
      let w = 0;
      (window as any).__walk.scene.traverse((o: any) =>
        [o.material].flat().forEach((m: any) => m?.map?.isCompressedTexture && m.map.anisotropy === 8 && (w = Math.max(w, m.map.image.width))),
      );
      return w;
    });
  await expect.poll(widest, { timeout: 60000 }).toBe(2048);
});

test("the environment panel lists the real Claude setup with each item's state, read only", async ({ page }) => {
  await boot(page, {
    setup: [
      { kind: "skill", name: "review", detail: "", state: "connected" },
      { kind: "agent", name: "planner", detail: "", state: "connected" },
      { kind: "mcp", name: "gitlab", detail: "stdio", state: "discovered" },
      { kind: "hook", name: "Stop", detail: "2", state: "connected" },
      { kind: "settings", name: "settings.json", detail: "", state: "error" },
    ],
  });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.locator("#of-quick").click();
  await page.locator("#of-env").click();
  const box = page.locator("#of-envBox");
  await expect(box).toBeVisible();
  await expect(box.getByRole("listitem").filter({ hasText: "gitlab" })).toContainText("Đã phát hiện");
  await expect(box.getByRole("listitem").filter({ hasText: "review" })).toContainText("Đã kết nối");
  await expect(box.getByRole("listitem").filter({ hasText: "settings.json" })).toContainText("Lỗi");
  await expect(box).toContainText("Skills");
  await expect(box).toContainText("MCP");
  expect((await callsTo(page, "claude_setup")).length).toBeGreaterThan(0);
  await page.locator("#of-quick").click();
  await page.locator("#of-env").click();
  await expect(box).toBeHidden();
});

test("the player picks a role (CEO by default): a CEO starts in the CEO's office, other roles at reception or where they stood", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  const zone = () =>
    page.evaluate(() => {
      const WK = (window as any).__walk.WK;
      return WK.zones.find((z: any) => WK.pos.x > z.x0 && WK.pos.x < z.x1 && WK.pos.z > z.z0 && WK.pos.z < z.z1)?.name ?? null;
    });
  // the start is where a new session of the Office places the player: open it again from a fresh page
  const enter = async () => {
    await page.reload();
    await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
    await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
    await page.evaluate(() => (window as any).__walk.setWalk(true));
    await page.waitForFunction(() => (window as any).__walk.WK.placed);
  };
  // default: CEO, in the CEO's office, and the HUD says so
  await expect(page.locator("#of-role")).toContainText("CEO");
  await enter();
  expect(await zone()).toBe("Phòng CEO");
  // a Tech Lead with no saved spot starts at reception
  await page.evaluate(() => (window as any).__walk.setRole("lead"));
  await expect(page.locator("#of-role")).toContainText("Tech Lead");
  await page.evaluate(() => (window as any).__walk.setWalk(false)); // leaving walk view saves no spot on the way out
  await page.evaluate(() => localStorage.removeItem("office.pose.company"));
  await enter();
  expect(await zone()).toBe("Sảnh");
  expect(await page.evaluate(() => localStorage.getItem("office.role"))).toBe("lead");
  // ... and where they stood last time once there is such a spot
  await page.evaluate(() => (window as any).__walk.setWalk(false));
  await page.evaluate(() => {
    const WK = (window as any).__walk.WK, z = WK.zones.find((z: any) => z.name === "Khu phố");
    localStorage.setItem("office.pose.company", JSON.stringify({ x: (z.x0 + z.x1) / 2, y: 0, z: (z.z0 + z.z1) / 2, yaw: 0, camYaw: 3.14, pitch: 0.3 }));
  });
  await enter();
  expect(await zone()).toBe("Khu phố");
  // a CEO always starts in the CEO's office
  await page.evaluate(() => (window as any).__walk.setRole("ceo"));
  await enter();
  expect(await zone()).toBe("Phòng CEO");
});

test("Quick Access opens the Terminal, the Agents view or the Monitor panel from anywhere in the Office", async ({ page }) => {
  await boot(page);
  const view = page.getByRole("group", { name: "Chế độ xem" });
  await view.getByRole("button", { name: "Office" }).click();
  const quick = page.locator("#of-quick");
  await quick.click();
  await page.locator("#of-quickBox").getByRole("button", { name: "Monitor" }).click();
  await expect(page.getByRole("button", { name: "Monitor", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(view.getByRole("button", { name: "Office" })).toHaveAttribute("aria-pressed", "true"); // still in the Office
  await quick.click();
  await page.locator("#of-quickBox").getByRole("button", { name: "Agents" }).click();
  await expect(view.getByRole("button", { name: "Agents" })).toHaveAttribute("aria-pressed", "true");
  await view.getByRole("button", { name: "Office" }).click();
  await quick.click();
  await page.locator("#of-quickBox").getByRole("button", { name: "Terminal" }).click();
  await expect(view.getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});

test("the player's workstation in the CEO's office: E there opens the real terminal (Workspace Mode)", async ({ page }) => {
  await boot(page);
  const view = page.getByRole("group", { name: "Chế độ xem" });
  await view.getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done && (window as any).__walk.pickable?.some((p: any) => p.userData.spot?.act === "work"), null, {
    timeout: 60000,
  });
  await page.locator("#of-walkview").click();
  await page.evaluate(() => {
    const w = (window as any).__walk,
      at = w.pickable.find((p: any) => p.userData.spot?.act === "work").getWorldPosition(w.WK.pos.clone());
    w.WK.pos.set(at.x, 0, at.z + 1.2);
    w.WK.until = performance.now() + 3000;
  });
  await expect(page.locator("#of-walkprompt")).toContainText("Máy trạm", { timeout: 5000 });
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  await expect(view.getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});

test("a bought decoration can be picked up, carried, turned and put down anywhere, and stays there", async ({ page }) => {
  await installTauri(page, {});
  await page.addInitScript(() => localStorage.setItem("office.shop", JSON.stringify(["globe"])));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done && (window as any).__walk.pickable?.some((p: any) => p.userData.decor === "globe"), null, {
    timeout: 60000,
  });
  await page.locator("#of-walkview").click();
  const globe = () =>
    page.evaluate(() => {
      const w = (window as any).__walk,
        g = w.world.children.find((c: any) => c.userData.decor === "globe");
      return g ? { x: g.position.x, z: g.position.z, r: g.rotation.y } : null;
    });
  const before = (await globe())!;
  // stand by it and pick it up
  await page.evaluate(() => {
    const w = (window as any).__walk,
      g = w.world.children.find((c: any) => c.userData.decor === "globe"),
      at = g.getWorldPosition(w.WK.pos.clone());
    w.WK.pos.set(at.x, 0, at.z + 1.2);
    w.WK.until = performance.now() + 3000;
  });
  await expect(page.locator("#of-walkprompt")).toContainText("Nhấc", { timeout: 5000 });
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  await expect(page.locator("#of-walkprompt")).toContainText("Đặt xuống");
  expect(await globe()).toBeNull(); // in hand, not in the room
  // walk two metres along x, turn it, put it down
  await page.evaluate(() => {
    const w = (window as any).__walk;
    w.WK.pos.x += 2;
    w.WK.until = performance.now() + 3000;
  });
  await page.keyboard.press("r");
  await page.waitForTimeout(300);
  await page.keyboard.press("e");
  await expect.poll(globe).not.toBeNull(); // back in the room
  const after = (await globe())!;
  expect(Math.abs(after.x - before.x)).toBeGreaterThan(1.5);
  expect(after.r).not.toBeCloseTo(before.r, 2);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("office.decorAt.company") ?? "{}"));
  expect(kept.globe[0]).toBeCloseTo(after.x, 1);
  // and it is still there in the next session
  await page.evaluate(() => (window as any).__walk.setWalk(false));
  await page.reload();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.world?.children.some((c: any) => c.userData.decor === "globe"), null, { timeout: 60000 });
  const back = (await globe())!;
  expect(back.x).toBeCloseTo(after.x, 1);
  expect(back.z).toBeCloseTo(after.z, 1);
});

test("a player who is not the CEO is greeted at reception, and each area explains itself once on the first visit", async ({ page }) => {
  await installTauri(page, {});
  await page.addInitScript(() => localStorage.setItem("office.role", "lead"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  const toast = page.locator("#of-walktoast");
  await expect(toast).toContainText("chào mừng");
  await expect(toast).toContainText("Tech Lead");
  const goTo = (name: string) =>
    page.evaluate((n) => {
      const w = (window as any).__walk,
        z = w.WK.zones.find((z: any) => z.name === n);
      w.WK.pos.set((z.x0 + z.x1) / 2, 0, (z.z0 + z.z1) / 2);
      w.WK.until = performance.now() + 3000;
    }, name);
  await goTo("Phòng họp");
  await expect(toast).toContainText("Phòng họp:");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("office.seen") ?? "[]"))).toContain("Phòng họp");
  // the second visit says nothing
  await goTo("Sảnh");
  await expect(toast).toBeHidden({ timeout: 6000 });
  await goTo("Phòng họp");
  await page.waitForTimeout(800);
  await expect(toast).toBeHidden();
});

test("the technology park across the street opens the partners: the real MCP servers", async ({ page }) => {
  await boot(page, { setup: [{ kind: "mcp", name: "gitlab", detail: "stdio", state: "discovered" }] });
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done && (window as any).__walk.pickable?.some((p: any) => p.userData.spot?.act === "partners"), null, {
    timeout: 60000,
  });
  await page.locator("#of-walkview").click();
  await page.evaluate(() => {
    const w = (window as any).__walk,
      at = w.pickable.find((p: any) => p.userData.spot?.act === "partners").getWorldPosition(w.WK.pos.clone());
    w.WK.pos.set(at.x, 0, at.z - 1.2); // the door faces the road
    w.WK.until = performance.now() + 3000;
  });
  await expect(page.locator("#of-walkprompt")).toContainText("Công viên công nghệ", { timeout: 5000 });
  await page.locator("#of-c").focus();
  await page.keyboard.press("e");
  const box = page.locator("#of-envBox");
  await expect(box).toBeVisible();
  await expect(box.getByRole("listitem").filter({ hasText: "gitlab" })).toContainText("Đã phát hiện");
  await expect(box).toContainText("hai lớp riêng");
});

test("the street has trees and furniture, a receptionist stands at reception and passers-by walk the pavements", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done && (window as any).__walk?.PPL.loaded, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  const npcs = () => page.evaluate(() => (window as any).__walk.npcs.map((n: any) => ({ role: n.role, x: n.p.root.position.x })));
  await expect.poll(async () => (await npcs()).length, { timeout: 20000 }).toBeGreaterThanOrEqual(3);
  const first = await npcs();
  expect(first.filter((n) => n.role === "reception")).toHaveLength(1);
  expect(first.filter((n) => n.role === "walk").length).toBeGreaterThanOrEqual(2);
  // passers-by move along the pavement; the receptionist stays
  await page.waitForTimeout(1500);
  const later = await npcs();
  expect(Math.abs(later.find((n) => n.role === "walk")!.x - first.find((n) => n.role === "walk")!.x)).toBeGreaterThan(0.5);
  expect(later.find((n) => n.role === "reception")!.x).toBeCloseTo(first.find((n) => n.role === "reception")!.x, 3);
  // the street's scanned furniture is there
  const env = await page.evaluate(() => {
    const ids: string[] = [];
    (window as any).__walk.world.traverse((o: any) => o.userData.envId && ids.push(o.userData.envId));
    return ids;
  });
  expect(env).toEqual(expect.arrayContaining(["modular_street_seating", "fire_hydrant"]));
});

test("the office stands beside a straight Bạch Đằng with no street under it, and far street things leave the scene", async ({ page }) => {
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  await page.waitForFunction(() => (window as any).__walk.city()?.group?.parent, null, { timeout: 60000 });
  const r = await page.evaluate(() => {
    const w = (window as any).__walk,
      c = w.city(),
      [x0, x1, z0, z1] = c.key.split(",").map(Number),
      under: number[] = [],
      bd: number[] = [];
    for (const road of c.data.roads)
      for (let i = 0; i < road.pts.length - 1; i++)
        for (let t = 0; t <= 1; t += 0.05) {
          const [x, z] = c.llToO([road.pts[i][0] + t * (road.pts[i + 1][0] - road.pts[i][0]), road.pts[i][1] + t * (road.pts[i + 1][1] - road.pts[i][1])]);
          if (x < x0 || x > x1 || z < z0 || z > z1) continue; // the footprint: rooms, street, the kiosks across
          (road.w >= 14 ? bd : under).push(z);
        }
    let n = 0;
    w.scene.traverse(() => n++);
    return { under: under.length, bd: bd.length, bend: Math.max(...bd) - Math.min(...bd), n };
  });
  expect(r.under).toBe(0); // no alley or footway runs into the office
  expect(r.bd).toBeGreaterThan(0); // Bạch Đằng is its street,
  expect(r.bend).toBeLessThan(1); // straight along its whole front
  expect(r.n).toBeLessThan(10000); // the street things of far cells are off the scene graph (45,000 tiny meshes walked every frame)
});

test("the walk goes up the Dragon Bridge's deck under its dragon, and the city's traffic drives", async ({ page }) => {
  test.setTimeout(120000);
  await boot(page);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 60000 });
  await page.locator("#of-walkview").click();
  // the dragon is a tube over the bridge; its west end stands over a deck
  await page.waitForFunction(() => (window as any).__walk.city()?.group && (window as any).__walk.city().dragon, null, { timeout: 60000 });
  const foot = await page.evaluate(() => {
    const w = (window as any).__walk;
    const [ax, az] = w.city().dragon.west,
      a = { x: ax, z: az };
    for (let off = -14; off <= 14; off += 0.5) {
      if ((w.cityHeight(a.x + off, a.z) ?? 0) < 0.5) continue;
      let z = a.z;
      while (z > a.z - 200 && (w.cityHeight(a.x + off, z) ?? 0) > 0.3) z -= 0.5;
      Object.assign(w.WK.pos, { x: a.x + off, z });
      w.WK.y = 0;
      w.WK.camYaw = Math.PI; // facing east, up the deck
      return true;
    }
    return false;
  });
  expect(foot).toBe(true);
  // the traffic's own state: only the vehicles near the player are drawn
  const cars = () => page.evaluate(() => { const t = (window as any).__walk.city().traffic, v = t.list.find((v: any) => v.kind === "car"); return [v.d, t.cars.count + t.bikes.count, t.list.length]; });
  const c0 = await cars();
  await page.keyboard.down("w");
  await page.waitForTimeout(4000);
  await page.keyboard.up("w");
  const y = await page.evaluate(() => (window as any).__walk.WK.y);
  expect(y).toBeGreaterThan(0.15); // standing on the rising deck, not the river
  const c1 = await cars();
  expect(Math.abs(c1[0] - c0[0])).toBeGreaterThan(5); // a car drove on
  expect(c1[1]).toBeGreaterThan(10); // vehicles are drawn round the player,
  expect(c1[1]).toBeLessThan(c1[2] / 3); // not the whole city's
  // some of the traffic waits at a red light, most of it drives; the lights' lamps are there
  const ds = () => page.evaluate(() => (window as any).__walk.city().traffic.list.map((v: any) => v.d as number));
  const d0 = await ds();
  await page.keyboard.down("w");
  await page.waitForTimeout(1000);
  await page.keyboard.up("w");
  const waiting = (await ds()).filter((d, i) => d === d0[i]).length;
  expect(waiting).toBeGreaterThan(0);
  expect(waiting).toBeLessThan(d0.length / 3);
  expect(await page.evaluate(() => (window as any).__walk.city().signals.red.length)).toBeGreaterThan(0);
  // bus stops on the widest streets; the river has its mirror (drawn only near the water); the dragon can breathe
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.busStops > 20 && !!c.mirror && typeof c.breath.breath === "function"; })).toBe(true);
  // what OpenStreetMap maps is in the city: its named places, bus stops and signals, and a name shows near the player
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.pois.length > 1000 && c.busStops > 50 && c.pois.some((p: any) => /Chính tòa/.test(p.name)); })).toBe(true);
  // the river: both mapped piers in their own outlines (the Love Bridge with its heart posts), the Trần Thị Lý Bridge's
  // leaning mast, and the walk along the banks (benches, planters, palms)
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.piers.length === 2 && c.piers.some((p: any) => p.name === "Cầu Tình Yêu" && p.posts > 8) && !!c.sail && c.riverside.palms > 100 && c.riverside.benches > 100; })).toBe(true);
  // APEC park's canopy with its sculptures, and the tour boats at their landing
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.apec.sculptures > 8 && c.apec.top > 6 && c.boats.length >= 1 && !!c.landing && c.cham?.length === 1 && c.cruise.length >= 1; })).toBe(true);
  // a boat out in the river is somewhere else a little later
  const boatAt = () => page.evaluate(() => { const b = (window as any).__walk.city().cruise[0].boat.position; return b.x + b.z; });
  const b0 = await boatAt();
  await expect.poll(async () => Math.abs((await boatAt()) - b0), { timeout: 15000 }).toBeGreaterThan(2);
  // Bạch Đằng walking street on the west bank: a gate at each end, stalls between
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.walkStreet.gates.length === 2 && c.walkStreet.stalls > 15 && c.walkStreet.bulbs > 100 && c.walkStreet.arches > 15 && !!c.flowerBed && c.yachts >= 1 && c.terraces.length === 2 && !!c.rose && c.sampans >= 2 && c.riverside.palms > 100 && c.doors > 100 && c.towerSigns > 10 && c.rooms > 1000; })).toBe(true);
  // its people are baked once the avatars are read: seated on the benches, standing at the stalls
  await expect.poll(() => page.evaluate(() => (window as any).__walk.city().crowd?.made ?? 0), { timeout: 60000 }).toBeGreaterThan(40);
  // a viewing terrace by the Dragon Bridge's east end carries the player
  expect(await page.evaluate(() => { const w = (window as any).__walk, t = w.city().terraces[0]; return w.cityHeight(t[0], t[1]); })).toBeGreaterThan(1);
  // the street at eye level: a kit of solid things before the shop bays (each of its bay's trade), kerbs along the roads
  expect(await page.evaluate(() => { const c = (window as any).__walk.city(); return c.bays > 10000 && c.kerbs > 5000 && c.baysAt.every((b: number[]) => b[3] >= 0 && b[3] < 16); })).toBe(true);
  // the riders near the player are people in street clothes, their hands on the grips
  await expect.poll(() => page.evaluate(() => (window as any).__walk.city().traffic.riderSets?.length), { timeout: 30000 }).toBe(4);
  expect(await page.evaluate(() => ["Male_Adult_02", "Female_Adult_01", "Male_Adult_05", "Female_Adult_03"].every((id) => (window as any).WALK.fbx[id]))).toBe(true);
});
