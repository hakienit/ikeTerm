import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, type Fake } from "./mock";

/**
 * IKE-368 (docs/host-language-spec.md section 4, AC 11 to 13, design 7.4): what the window says when the terminal refuses a typed key.
 * The page's clock stands still from its first line: only `runFor` moves it.
 */

const SAID = "Terminal không nhận được phím bạn vừa gõ: ";
const STOPPING = "Terminal đang được dừng";
const FULL = "Chương trình không đọc dữ liệu nhập: đã có hơn 1 MiB đang chờ";

const saved: Fake = {
  session: JSON.stringify({
    tabs: [{ id: "tab-live", title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1" }],
    active: 0,
  }),
  hostSessions: [{ session: "tab-live", pid: 777, desired: "running", observed: "running", argv: ["claude"], cwd: "/r/app" }],
};

async function boot(page: Page, fake: Fake) {
  await page.clock.install({ time: new Date("2026-12-23T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-23T10:00:00Z"));
  await installTauri(page, fake);
  await page.goto("/");
}

/** From now on a `pty_write` is refused with `__refuse` while it is set; `__refused` counts the refusals. */
async function wrapWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    const real = w.__TAURI_INTERNALS__.invoke;
    w.__refused = 0;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: unknown, options: unknown) => {
      const out = await real(cmd, args, options);
      if (cmd !== "pty_write" || !w.__refuse) return out;
      w.__refused++;
      throw w.__refuse;
    };
  });
}

const refuse = (page: Page, reason: string | null) => page.evaluate((r) => ((window as any).__refuse = r), reason);
const refused = (page: Page) => page.evaluate(() => (window as any).__refused as number);
const written = async (page: Page) => (await callsTo(page, "pty_write")).map((c) => c.args.data);
const toast = (page: Page) => page.locator("#toasts").getByRole("alert").filter({ hasText: SAID });
const focus = (page: Page) => page.locator(".xterm-helper-textarea").first().focus();

/** Types the keys and waits until each was refused. */
async function typeRefused(page: Page, keys: string) {
  const before = await refused(page);
  await focus(page);
  await page.keyboard.type(keys);
  await expect.poll(() => refused(page)).toBe(before + keys.length);
}

/** A tab whose program runs. */
async function running(page: Page) {
  await boot(page, saved);
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length).toBe(1);
  await wrapWrites(page);
}

async function end(page: Page) {
  await emit(page, "pty-exit:tab-live", null);
  await expect(page.getByRole("button", { name: "Mở lại" })).toBeVisible();
}

for (const [when, stopping] of [
  ["a running program", false],
  ["a program the host is stopping", true],
] as const)
  test(`a key refused in the tab of ${when} is named in an error toast with the reason, and the next key is still sent`, async ({ page }) => {
    await running(page);
    if (stopping) {
      await emit(page, "pty-state:tab-live", { desired: "stopped", observed: "running" });
      await expect(page.getByText("Đang dừng…")).toBeVisible();
    }
    await refuse(page, STOPPING);
    await typeRefused(page, "a");
    await page.clock.runFor(1000);
    await expect(toast(page).locator("p")).toHaveText(SAID + STOPPING);

    await refuse(page, null);
    await focus(page);
    await page.keyboard.type("b");
    await expect.poll(() => written(page)).toEqual(["a", "b"]);
  });

test("ten refused keys show one toast", async ({ page }) => {
  await running(page);
  await refuse(page, FULL);
  await typeRefused(page, "abcde");
  await page.clock.runFor(1000);
  await expect(toast(page)).toHaveCount(1);
  await typeRefused(page, "fghij");
  await page.clock.runFor(1000);
  await expect(toast(page)).toHaveCount(1);
  await expect(toast(page).locator("p")).toHaveText(SAID + FULL);
});

test("a refusal for another reason replaces the toast with one that has the new reason", async ({ page }) => {
  await running(page);
  await refuse(page, FULL);
  await typeRefused(page, "a");
  await page.clock.runFor(1000);
  await expect(toast(page).locator("p")).toHaveText(SAID + FULL);

  await refuse(page, STOPPING);
  await typeRefused(page, "b");
  await page.clock.runFor(1000);
  await expect(toast(page)).toHaveCount(1);
  await expect(toast(page).locator("p")).toHaveText(SAID + STOPPING);
});

test("a key refused after the program ended shows no toast", async ({ page }) => {
  await running(page);
  await end(page);
  await refuse(page, "Phiên đã kết thúc");
  await typeRefused(page, "a");
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);
});

test("a key refused 300 ms before the program ends shows no toast", async ({ page }) => {
  await running(page);
  await refuse(page, "Terminal không nhận thêm dữ liệu nhập");
  await typeRefused(page, "a");
  await page.clock.runFor(300);
  await end(page);
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);
});

test("a key refused in a tab whose program never started shows no toast", async ({ page }) => {
  await boot(page, { ...saved, hostDown: "wrong token" });
  await expect(page.getByRole("button", { name: "Mở lại" })).toBeVisible();
  await wrapWrites(page);
  await refuse(page, "no session tab-live");
  await typeRefused(page, "a");
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);
});

test("a refused focus or mouse report shows no toast, and a key refused after it does", async ({ page }) => {
  await running(page);
  await refuse(page, FULL);
  await focus(page);
  // the program asks to be told when the window gains or loses the focus, and what the mouse does (SGR form)
  await emit(page, "pty-data:tab-live", "\x1b[?1004h\x1b[?1003h\x1b[?1006h");
  await page.clock.runFor(100);
  await page.locator(".xterm-helper-textarea").first().blur();
  await focus(page);
  const screen = (await page.locator(".xterm-screen").first().boundingBox())!;
  await page.mouse.move(screen.x + 40, screen.y + 40);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(screen.x + 120, screen.y + 80);
  const mouse = /^\x1b\[<\d+;\d+;\d+[Mm]$/;
  await expect.poll(async () => (await written(page)).filter((d) => mouse.test(d)).length).toBeGreaterThan(1);
  await expect.poll(async () => (await written(page)).filter((d) => d === "\x1b[I" || d === "\x1b[O").length).toBeGreaterThan(1);
  // nothing but reports was sent, and each was refused
  expect((await written(page)).filter((d) => d !== "\x1b[I" && d !== "\x1b[O" && !mouse.test(d))).toEqual([]);
  await expect.poll(async () => (await refused(page)) - (await written(page)).length).toBe(0);
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);

  await typeRefused(page, "a");
  await page.clock.runFor(1000);
  await expect(toast(page).locator("p")).toHaveText(SAID + FULL);
});

test("a key refused after the local host was lost shows no toast", async ({ page }) => {
  // the recovery is refused, so the tab and its view stay as they are under the banner
  await boot(page, { ...saved, recoverError: "another protocol", recoverRetry: false });
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length).toBe(1);
  await wrapWrites(page);
  await emit(page, "host-lost", { sessions: ["tab-live"] });
  await expect(page.getByTestId("host-lost-banner")).toBeVisible();
  await refuse(page, "host connection lost");
  await typeRefused(page, "a");
  await page.clock.runFor(3000);
  await expect(page.getByTestId("host-lost-banner")).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
});

test("a tab closed within 500 ms of a refused key shows no toast", async ({ page }) => {
  await running(page);
  await refuse(page, FULL);
  await typeRefused(page, "a");
  await page.clock.runFor(300);
  await page.locator("aside [data-tab-row]").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Đóng tab" }).click();
  await expect.poll(async () => (await callsTo(page, "pty_kill")).length).toBe(1);
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);
});

test("a tab attached to an ended session shows no toast for a refused key", async ({ page }) => {
  // no `pty-exit` is sent here: the page knows the end only from the host's list
  await boot(page, { ...saved, hostSessions: [{ ...saved.hostSessions![0], pid: null, desired: "stopped", observed: "exited" }] });
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length).toBe(1);
  await wrapWrites(page);
  await refuse(page, "Phiên đã kết thúc");
  await typeRefused(page, "a");
  await page.clock.runFor(2000);
  await expect(toast(page)).toHaveCount(0);
});

test("a tab opened again after a refused key has no old toast", async ({ page }) => {
  await running(page);
  await refuse(page, FULL);
  await typeRefused(page, "a");
  await page.clock.runFor(1000);
  await expect(toast(page)).toHaveCount(1);
  await end(page);
  await page.getByRole("button", { name: "Mở lại" }).click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(1);
  await expect(toast(page)).toHaveCount(0);
});
