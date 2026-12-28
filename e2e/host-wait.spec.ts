import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, emit, installTauri, releaseHost, setFake, type Fake } from "./mock";

/**
 * IKE-366 (docs/host-wait-spec.md sections 5 and 6, AC 8 and 9): what the window says while the host starts, and which failures of the host
 * are tried again by themselves. The page's clock stands still from its first line: only `runFor` moves it.
 */

const mod = isMacRun ? "Meta" : "Control+Shift";
const STARTING = "Host đang khởi động, terminal sẽ mở khi host sẵn sàng.";
const DOWN = "Host không chạy, terminal không mở được: ";
const AUTO = "Tự khôi phục";

async function boot(page: Page, fake: Fake) {
  await page.clock.install({ time: new Date("2026-12-22T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-22T10:00:00Z"));
  await installTauri(page, fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "host_status")).length).toBeGreaterThan(0);
}

const banner = (page: Page) => page.getByTestId("host-lost-banner");
const quiet = (page: Page) => page.getByTestId("host-starting");
const count = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;
const tries = (page: Page) => count(page, "host_recover");

test("a host that answers within 3 s is not talked about", async ({ page }) => {
  await boot(page, { holdHost: true });
  await page.clock.runFor(2900);
  await expect(quiet(page)).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  await releaseHost(page);
  await page.clock.runFor(5000);
  await expect(quiet(page)).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
});

test("a host slower than 3 s is named in a quiet line with no button, the window works, and the line goes when the host answers", async ({ page }) => {
  await boot(page, { holdHost: true });
  await page.clock.runFor(3100);
  await expect(quiet(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: STARTING })).toBeVisible();
  await expect(quiet(page).getByRole("button")).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  expect(await count(page, "pty_spawn")).toBe(0);
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  await expect(page.getByRole("button", { name: "Agent", exact: true })).toBeVisible();
  await releaseHost(page);
  await expect(quiet(page)).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  await page.clock.resume();
  await expect.poll(() => count(page, "pty_spawn")).toBeGreaterThan(0);
});

test("a start that fails after the quiet line shows its reason in place of the line", async ({ page }) => {
  await boot(page, { holdHost: true, hostDown: "no answer in 30 s" });
  await page.clock.runFor(3100);
  await expect(quiet(page)).toBeVisible();
  await releaseHost(page);
  await expect(banner(page)).toContainText(`${DOWN}no answer in 30 s`);
  await expect(quiet(page)).toHaveCount(0);
});

test("a failed start is tried three times, after 1, 2 and 4 s, and then waits for Try again", async ({ page }) => {
  await boot(page, { hostDown: "no answer", hostRetry: true, recoverError: "still no answer" });
  const retry = banner(page).getByRole("button", { name: "Thử lại" });
  await expect(banner(page)).toContainText(`${DOWN}no answer`);
  await expect(banner(page)).toContainText("Tự khôi phục sau 1 giây.");
  await expect(retry).toBeVisible();

  await page.clock.runFor(900);
  expect(await tries(page)).toBe(0);
  await page.clock.runFor(200);
  expect(await tries(page)).toBe(1);
  await expect(banner(page)).toContainText("still no answer");
  await expect(banner(page)).toContainText("Tự khôi phục sau 2 giây.");

  await page.clock.runFor(1800);
  expect(await tries(page)).toBe(1);
  await page.clock.runFor(300);
  expect(await tries(page)).toBe(2);
  await expect(banner(page)).toContainText("Tự khôi phục sau 4 giây.");

  await page.clock.runFor(3700);
  expect(await tries(page)).toBe(2);
  await page.clock.runFor(400);
  expect(await tries(page)).toBe(3);
  await expect(retry).toBeEnabled();
  await expect(banner(page)).not.toContainText(AUTO);
  await page.clock.runFor(120_000);
  expect(await tries(page)).toBe(3);

  const spawns = await count(page, "pty_spawn");
  await setFake(page, { hostDown: null, recoverError: undefined });
  await retry.click();
  await expect(banner(page)).toHaveCount(0);
  expect(await tries(page)).toBe(4);
  await page.clock.resume();
  await expect.poll(() => count(page, "pty_spawn")).toBeGreaterThan(spawns);
});

test("an automatic try that succeeds takes the banner away and starts the tabs again", async ({ page }) => {
  await boot(page, { hostDown: "no answer", hostRetry: true });
  await expect(banner(page)).toContainText("Tự khôi phục sau 1 giây.");
  const spawns = await count(page, "pty_spawn");
  await setFake(page, { hostDown: null });
  await page.clock.runFor(1100);
  expect(await tries(page)).toBe(1);
  await expect(banner(page)).toHaveCount(0);
  await page.clock.resume();
  await expect.poll(() => count(page, "pty_spawn")).toBeGreaterThan(spawns);
});

test("a refused start gets no automatic try, only the button", async ({ page }) => {
  await boot(page, { hostDown: "wrong token" });
  await expect(banner(page)).toContainText(`${DOWN}wrong token`);
  await expect(banner(page).getByRole("button", { name: "Thử lại" })).toBeEnabled();
  await expect(banner(page)).not.toContainText(AUTO);
  await page.clock.runFor(120_000);
  expect(await tries(page)).toBe(0);
});

test("a try that is refused ends the automatic tries of a failed start", async ({ page }) => {
  await boot(page, { hostDown: "no answer", hostRetry: true, recoverError: "wrong token", recoverRetry: false });
  await expect(banner(page)).toContainText("Tự khôi phục sau 1 giây.");
  await page.clock.runFor(1100);
  expect(await tries(page)).toBe(1);
  await expect(banner(page)).toContainText("wrong token");
  await expect(banner(page).getByRole("button", { name: "Thử lại" })).toBeEnabled();
  await expect(banner(page)).not.toContainText(AUTO);
  await page.clock.runFor(120_000);
  expect(await tries(page)).toBe(1);
});

test("a try that is refused ends the automatic tries after a host was lost", async ({ page }) => {
  const tab = { title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1", id: "tab-live" };
  const running = { session: "tab-live", pid: 777, desired: "running", observed: "running", exitCode: null, argv: ["claude"], cwd: "/r/app" };
  await boot(page, {
    session: JSON.stringify({ tabs: [tab], active: 0 }),
    hostSessions: [running],
    recoverError: "another protocol",
    recoverRetry: false,
  } as Fake);
  await expect.poll(() => count(page, "pty_attach")).toBe(1);
  await emit(page, "host-lost", { sessions: ["tab-live"] });
  await expect(banner(page)).toContainText("Tự khôi phục sau 1 giây.");
  await page.clock.runFor(1100);
  expect(await tries(page)).toBe(1);
  await expect(banner(page)).toContainText("another protocol");
  await expect(banner(page).getByRole("button", { name: "Khôi phục" })).toBeEnabled();
  await expect(banner(page)).not.toContainText(AUTO);
  await page.clock.runFor(120_000);
  expect(await tries(page)).toBe(1);
});

const saved = (id: string) => ({
  session: JSON.stringify({ tabs: [{ id, title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1" }], active: 0 }),
  hostSessions: [{ session: id, pid: 777, desired: "running", observed: "running", exitCode: null, argv: ["claude"], cwd: "/r/app" }],
});
/** The `pty_*` calls for one terminal id, in order. */
const ptyOf = async (page: Page, cmd: string, id: string) => (await callsTo(page, cmd)).filter((c) => c.args.id === id).length;

async function closeTab(page: Page) {
  await page.locator("aside [data-tab-row]").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Đóng tab" }).click();
}

test("the automatic try keeps the session a failed tab's id still has, and closing the tab then ends it", async ({ page }) => {
  await boot(page, { ...saved("tab-live"), hostDown: "no answer", hostRetry: true } as Fake);
  await expect.poll(() => ptyOf(page, "pty_spawn", "tab-live")).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Mở lại" })).toBeVisible();
  const spawns = await ptyOf(page, "pty_spawn", "tab-live");
  await setFake(page, { hostDown: null });
  await page.clock.runFor(1100);
  await expect(banner(page)).toHaveCount(0);
  await page.clock.resume();
  // the same id is started again, which the host answers by attaching to the living session
  await expect.poll(() => ptyOf(page, "pty_spawn", "tab-live")).toBeGreaterThan(spawns);
  await expect(page.getByRole("button", { name: "Mở lại" })).toHaveCount(0);
  expect(await ptyOf(page, "pty_kill", "tab-live")).toBe(0);

  await closeTab(page);
  await expect.poll(() => ptyOf(page, "pty_kill", "tab-live")).toBe(1);
});

test("closing a tab that could not start still ends the session of its id", async ({ page }) => {
  await boot(page, { ...saved("tab-live"), hostDown: "wrong token" } as Fake);
  await expect(page.getByRole("button", { name: "Mở lại" })).toBeVisible();
  expect(await ptyOf(page, "pty_kill", "tab-live")).toBe(0);
  await closeTab(page);
  await expect.poll(() => ptyOf(page, "pty_kill", "tab-live")).toBe(1);
});

test("a tab that started ends its old session before it is opened again", async ({ page }) => {
  await boot(page, { session: saved("tab-live").session });
  await expect.poll(() => ptyOf(page, "pty_spawn", "tab-live")).toBeGreaterThan(0);
  await page.clock.resume();
  const spawns = await ptyOf(page, "pty_spawn", "tab-live");
  await emit(page, "pty-exit:tab-live", null);
  await page.getByRole("button", { name: "Mở lại" }).click();
  await expect.poll(() => ptyOf(page, "pty_spawn", "tab-live")).toBeGreaterThan(spawns);
  expect(await ptyOf(page, "pty_kill", "tab-live")).toBe(1);
});

test("a rejection that is only a text is shown as it is", async ({ page }) => {
  await boot(page, { hostDown: "no answer" });
  await page.evaluate(() => {
    const w = window as any;
    const real = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: unknown, options: unknown) => {
      if (cmd === "host_recover") throw "command host_recover not found";
      return real(cmd, args, options);
    };
  });
  await banner(page).getByRole("button", { name: "Thử lại" }).click();
  await expect(banner(page)).toContainText(`${DOWN}command host_recover not found`);
});

/** A new Claude tab by keyboard, while the host is still starting; returns the id it spawns. */
async function openWhileStarting(page: Page) {
  await page.clock.resume();
  await expect.poll(async () => (await callsTo(page, "load_session")).length).toBeGreaterThan(0);
  await page.keyboard.press(`${mod}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  return (await callsTo(page, "pty_spawn"))[0].args.id as string;
}
const rows = (page: Page) => page.locator("aside [data-tab-row]");
const savedNow = async (page: Page) => {
  const last = (await callsTo(page, "save_session")).at(-1);
  return last ? (JSON.parse(last.args.json as string) as { tabs: { id: string; seq: number }[]; active: number; grid?: boolean }) : null;
};

test("tabs saved by the last run come back beside a tab opened while the host started, which stays as it was", async ({ page }) => {
  const tab = (id: string, seq: number) => ({ id, seq, title: "Claude", command: ["claude"], repo: "/r/app", cwd: null, sessionId: `claude-${id}` });
  await boot(page, { holdHost: true, session: JSON.stringify({ tabs: [tab("tab-a", 0), tab("tab-b", 1)], active: 1, grid: true, panes: [0, 1] }) });
  const id = await openWhileStarting(page);
  const pane = page.locator(`[data-pane="${id}"]`);
  const element = await pane.locator(".xterm").elementHandle();
  // the host holds a saved tab's session, and the new tab's own: its spawn waited on the same start
  const session = (s: string) => ({ session: s, pid: 777, desired: "running", observed: "running", exitCode: null, argv: ["claude"], cwd: "/r/app" });
  await setFake(page, { hostSessions: [session("tab-a"), session(id)] });
  await releaseHost(page);
  await expect(rows(page)).toHaveCount(3);
  await expect.poll(async () => (await savedNow(page))?.tabs.map((t) => t.id)).toEqual(["tab-a", "tab-b", id]);
  const now = (await savedNow(page))!;
  expect(now.active).toBe(2);
  expect(now.grid).toBe(true);
  expect(new Set(now.tabs.map((t) => t.seq)).size).toBe(3);
  await expect(pane).toBeVisible();
  expect(await element!.evaluate((e) => e.isConnected)).toBe(true);
  expect(await callsTo(page, "pty_kill")).toEqual([]);
});

for (const [name, session] of [
  ["no tab was saved", null],
  ["the saved file is broken", "not json"],
] as const)
  test(`no extra Shell is opened beside a tab opened while the host started, when ${name}`, async ({ page }) => {
    await boot(page, { holdHost: true, session });
    const id = await openWhileStarting(page);
    await setFake(page, {
      hostSessions: [{ session: id, pid: 777, desired: "running", observed: "running", exitCode: null, argv: ["claude"], cwd: "/r/app" }],
    });
    await releaseHost(page);
    await expect.poll(async () => (await savedNow(page))?.tabs.map((t) => t.id)).toEqual([id]);
    await expect(rows(page)).toHaveCount(1);
    expect((await savedNow(page))!.active).toBe(0);
    expect(await callsTo(page, "pty_kill")).toEqual([]);
  });

test("a worktree opened while the host starts gets a new session, not the one a saved tab is about to resume", async ({ page }) => {
  await boot(page, { holdHost: true, pastSessions: [{ sessionId: "claude-s1", title: "Fix", updated: 1 }] } as Fake);
  await page.clock.resume();
  await page.locator("aside").getByRole("button", { name: "main", exact: true }).click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  expect((await callsTo(page, "pty_spawn"))[0].args.command).not.toContain("--resume");
});

test("a schedule that falls due while the host starts is run, and its prompt waits in the inbox instead of opening a tab", async ({ page }) => {
  const monitor = {
    id: "m1",
    name: "Nightly",
    repo: "/r/app",
    kind: "cron",
    tool: "gitlab",
    params: { cron: "* * * * *" },
    everySec: 60,
    on: true,
    deliver: "session",
    // a tab opened meanwhile has this name too: it is not the one the monitor was set to
    target: { name: "Claude" },
    whenClosed: "open",
    template: "{{events}}",
  };
  await boot(page, { holdHost: true, monitorsJson: JSON.stringify({ monitors: [monitor], snapshots: {}, lastRun: {}, errors: {}, events: [], inbox: [] }) });
  await openWhileStarting(page);
  await page.clock.runFor(4000);
  const inbox = async () => {
    const last = (await callsTo(page, "monitors_save")).at(-1);
    return last ? (JSON.parse(last.args.json as string).inbox as unknown[]).length : 0;
  };
  await expect.poll(inbox).toBe(1);
  expect(await count(page, "pty_spawn")).toBe(1); // only the tab opened by hand
  expect(await count(page, "pty_write")).toBe(0);
});

test("a tab opened and closed while the host starts stays closed, and its session is ended", async ({ page }) => {
  await boot(page, { holdHost: true });
  // its own spawn is still waiting for the host, as the real one does
  await page.evaluate(() => {
    const w = window as any;
    const real = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: unknown) => {
      const out = await real(cmd, args, options);
      return cmd === "pty_spawn" && args.command[0] === "claude" ? new Promise(() => {}) : out;
    };
  });
  const id = await openWhileStarting(page);
  await closeTab(page);
  await expect.poll(() => ptyOf(page, "pty_kill", id)).toBe(1);
  // the host lists sessions before the kill reached it
  await setFake(page, { hostSessions: [{ session: id, pid: 777, desired: "running", observed: "running", exitCode: null, argv: ["claude"], cwd: "/r/app" }] });
  await releaseHost(page);
  await expect.poll(async () => (await savedNow(page))?.tabs.length).toBe(1);
  expect((await savedNow(page))!.tabs[0].id).not.toBe(id);
});

test("tabs whose process never started are still saved, and keep the session they were to resume", async ({ page }) => {
  const tab = (id: string) => ({ id, title: "Claude", command: ["claude"], repo: "/r/app", cwd: null, sessionId: `claude-${id}` });
  await boot(page, { hostDown: "wrong token", session: JSON.stringify({ tabs: [tab("tab-a"), tab("tab-b")], active: 1 }) });
  await page.clock.resume();
  // both panes have said their process did not start, the hidden one too
  await expect(page.locator("button", { hasText: "Mở lại" })).toHaveCount(2);
  await expect
    .poll(async () => (await savedNow(page))?.tabs.map((t: any) => [t.id, t.sessionId]))
    .toEqual([
      ["tab-a", "claude-tab-a"],
      ["tab-b", "claude-tab-b"],
    ]);
});

test("a tab that failed to start and was opened again is dropped like any other once its process ends", async ({ page }) => {
  await boot(page, { hostDown: "wrong token", session: saved("tab-live").session });
  await page.clock.resume();
  await expect(page.getByRole("button", { name: "Mở lại" })).toBeVisible();
  await setFake(page, { hostDown: null });
  const spawns = await ptyOf(page, "pty_spawn", "tab-live");
  await page.getByRole("button", { name: "Mở lại" }).click();
  await expect.poll(() => ptyOf(page, "pty_spawn", "tab-live")).toBeGreaterThan(spawns);
  await emit(page, "pty-exit:tab-live", null);
  await expect.poll(async () => (await savedNow(page))?.tabs.length).toBe(0);
});

async function openPastSession(page: Page) {
  await page.locator("aside").getByRole("button", { name: "main", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Phiên cũ", exact: true }).click();
  await page.getByRole("menuitem", { name: /Fix/ }).click();
}

test("a session cannot be resumed by hand before the last run's tabs are back", async ({ page }) => {
  await boot(page, { holdHost: true, pastSessions: [{ sessionId: "claude-s1", title: "Fix", updated: 1 }] } as Fake);
  await page.clock.resume();
  await openPastSession(page);
  await expect(page.getByText("ikeTerm đang mở lại các tab của lần trước")).toBeVisible();
  expect(await count(page, "pty_spawn")).toBe(0);
  await releaseHost(page);
  await expect.poll(() => count(page, "pty_spawn")).toBeGreaterThan(0);
  await openPastSession(page);
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).at(-1)?.args.command).toContain("claude-s1");
});

/** Holds the answer of the first `pty_write` until `__answer()`; with `fails` that answer is an error. */
async function holdFirstWrite(page: Page, fails = false) {
  await page.evaluate((fails) => {
    const w = window as any;
    const real = w.__TAURI_INTERNALS__.invoke;
    let held = false;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: unknown, options: unknown) => {
      const out = await real(cmd, args, options);
      if (cmd !== "pty_write" || held) return out;
      held = true;
      await new Promise<void>((r) => (w.__answer = r));
      if (fails) throw "no answer";
      return out;
    };
  }, fails);
}
const written = async (page: Page) => (await callsTo(page, "pty_write")).map((c) => c.args.data);
const answer = (page: Page) => page.evaluate(() => (window as any).__answer());

async function typingBoot(page: Page, fails = false) {
  await boot(page, saved("tab-live") as Fake);
  await page.clock.resume();
  await expect.poll(() => count(page, "pty_attach")).toBe(1);
  await holdFirstWrite(page, fails);
  await page.locator(".xterm-helper-textarea").first().focus();
  await page.keyboard.type("abc");
}

for (const [how, fails] of [
  ["answers", false],
  ["fails", true],
] as const)
  test(`typed keys are written one at a time in the order typed, also when the first write ${how}`, async ({ page }) => {
    await typingBoot(page, fails);
    expect(await written(page)).toEqual(["a"]);
    await answer(page);
    await expect.poll(() => written(page)).toEqual(["a", "b", "c"]);
  });

test("keys still waiting when a tab closes are not written to its id", async ({ page }) => {
  await typingBoot(page);
  await closeTab(page);
  await expect.poll(() => ptyOf(page, "pty_kill", "tab-live")).toBe(1);
  await answer(page);
  // the chain has run by the next turn of the page's loop
  expect(await written(page)).toEqual(["a"]);
});
