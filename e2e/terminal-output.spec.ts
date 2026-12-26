import { expect, test, type Page } from "@playwright/test";
import * as fx from "./fixtures/terminal-images";
import { SEQUENCE_LIMIT } from "../src/lib/termImages";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";
import { READY, boot, feed, grid, heldCount, mod, rowsOf, small, spawnedId, writes } from "./terminal-images-helpers";

// IKE-415 / T3: heavy output (docs/terminal-output-spec.md AC9 to AC12, sections 5.3 and 5.4), with the real xterm.
// Every piece of a flood is emitted in ONE task of the page, so xterm cannot parse between two of them and the skip is certain. The page
// builds the flood itself. The terminal object is not reachable from the page: its modes and active buffer are asked of the terminal
// (DECRQM, DECRQSS), by queries in the newest part of the flood, which is never skipped.

const GAP = /\[đã bỏ qua ([0-9][0-9.,]*) MB đầu ra: chương trình in nhanh hơn terminal đọc kịp\]/;
/** The spec gives the whole sentence for the line only; a tile is held to the words that matter. */
const TILE = /đã bỏ qua [0-9][0-9.,]* MB đầu ra/;
const EXIT = "[Process đã thoát]";
const PIECE = 64 * 1024;
/** Pieces of 64 KiB after the mode piece: 16 MiB less one piece, and 20 MiB. */
const BELOW = 255;
const ABOVE = 320;

const ALT = "\u001b[?1049h";
/** Bracketed paste, mouse with SGR, application cursor keys, cursor hidden, green text, a title, a cursor and a device query, each twice. */
const MODES = "\u001b[?2004h\u001b[?1000h\u001b[?1006h\u001b[?1h\u001b[?25l\u001b]0;Gap title\u0007\u001b[32m\u001b[6n\u001b[6n\u001b[c\u001b[c";
const ASK = "\u001b[?1049$p\u001b[?2004$p\u001b[?1000$p\u001b[?1006$p\u001b[?1$p\u001b[?25$p\u001bP$qr\u001b\\";
/** DECRPM: 1 is set, 2 is reset. */
const modesLeft = (alt: boolean) => [
  `\u001b[?1049;${alt ? 1 : 2}$y`,
  "\u001b[?2004;1$y",
  "\u001b[?1000;1$y",
  "\u001b[?1006;1$y",
  "\u001b[?1;1$y",
  "\u001b[?25;2$y",
];
const cursorReplies = async (page: Page, id: string) =>
  // eslint-disable-next-line no-control-regex
  (await writes(page, id)).filter((d) => /^\u001b\[\d+;\d+R$/.test(d));
// eslint-disable-next-line no-control-regex
const modeReplies = async (page: Page, id: string) => (await writes(page, id)).filter((d) => /^\u001b\[\?\d+;\d\$y$/.test(d));
const regionReply = async (page: Page, id: string) => (await writes(page, id)).find((d) => d.startsWith("\u001bP1$r"));
const deviceReplies = async (page: Page, id: string) => (await writes(page, id)).filter((d) => d === fx.DA1_REPLY);

/** `tooBig`: the length of a picture sequence over the guard's limit, built in the page. `stay`: no exit. */
type Flood = { modes: string; tooBig?: number; early?: string[]; pieces: number; tail: string; stay?: boolean };

/** A first line, modes, the big sequence, `early`, `pieces` of filler that repaint one line (so nothing scrolls away), tail, exit: all in one task. */
async function flood(page: Page, id: string, f: Flood) {
  await page.evaluate(
    ({ id, f, size }) => {
      const fake = (window as any).__fake;
      const send = (text: string) => fake.emit(`pty-data:${id}`, text);
      const line = "x".repeat(63) + "\r";
      const filler = line.repeat(size / line.length);
      send("BEFORE-FLOOD\r\n");
      send(f.modes);
      if (f.tooBig) send("\u001b]1337;File=inline=1:" + "A".repeat(f.tooBig) + "\u0007");
      for (const piece of f.early ?? []) send(piece);
      for (let i = 0; i < f.pieces; i++) send(filler);
      send(f.tail);
      if (!f.stay) fake.emit(`pty-exit:${id}`, null);
    },
    { id, f, size: PIECE },
  );
}

const screen = (page: Page, id: string) =>
  rowsOf(page, id).evaluate((el) => Array.from(el.children, (row) => (row.textContent ?? "").replace(/\s+$/, "")).filter(Boolean));
/** The rows once `text` is among them. xterm answers a query as it parses and draws a frame later, so a reply does not say the screen is drawn. */
async function drawn(page: Page, id: string, text: string) {
  let rows: string[] = [];
  await expect.poll(async () => (rows = await screen(page, id)), { timeout: READY }).toContain(text);
  return rows;
}
/** The exit line is on screen only after all that came before it was parsed. */
const exited = (page: Page, id: string) => expect.poll(async () => (await screen(page, id)).at(-1), { timeout: READY }).toBe(EXIT);
/** The words as a tile of the pane, not as text in the terminal. */
const tile = (page: Page, id: string) => page.locator(`[data-pane="${id}"]`).getByText(TILE).and(page.locator(":not(.xterm *)"));
const skippedMb = (text: string) => Number(GAP.exec(text)![1].replace(",", "."));

test("AC9, AC10, AC12: past the limit a shell says in a line what was skipped, keeps the modes and colour, answers the query once", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await flood(page, id, { modes: MODES, pieces: ABOVE, tail: `TAIL-MARK\r\n${ASK}\u001b` });

  await exited(page, id);
  const all = (await screen(page, id)).join("\n");
  expect(all).toMatch(GAP);
  expect(skippedMb(all)).toBeGreaterThan(4);
  expect(skippedMb(all)).toBeLessThan(22);
  expect(all.indexOf("TAIL-MARK")).toBeGreaterThan(all.search(GAP));
  await expect(tile(page, id)).toHaveCount(0);
  // the green set in the skipped part still holds for the text after it
  await expect(rowsOf(page, id).locator(".xterm-fg-2").filter({ hasText: "TAIL-MARK" })).toHaveCount(1);
  await expect.poll(() => modeReplies(page, id), { timeout: READY }).toEqual(modesLeft(false));
  expect(await cursorReplies(page, id)).toHaveLength(1);
  expect(await deviceReplies(page, id)).toHaveLength(1);
});

test("AC9, AC10: a full-screen program switched on in the skipped part is in its screen and region, and the words are a tile", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await flood(page, id, { modes: `${ALT}\u001b[3;7r${MODES}`, pieces: ABOVE, tail: `TAIL-MARK\r\n${ASK}` });

  await exited(page, id);
  await expect.poll(() => modeReplies(page, id), { timeout: READY }).toEqual(modesLeft(true));
  await expect.poll(() => regionReply(page, id), { timeout: READY }).toBe("\u001bP1$r3;7r\u001b\\");
  expect(await cursorReplies(page, id)).toHaveLength(1);
  await expect(tile(page, id)).toBeVisible();
  const all = (await screen(page, id)).join("\n");
  expect(all).not.toMatch(GAP);
  expect(all).toContain("TAIL-MARK");
  // the normal screen is not the active one
  expect(all).not.toContain("BEFORE-FLOOD");
});

test("AC9, AC12: in a tab started with a command the words are a tile, nothing is written, and the title of the skipped part is taken", async ({ page }) => {
  // the first tab started with a command has pid 4000 in the mock
  await boot(page, { agents: { 4000: { status: "busy", sessionId: "s", name: "made-up-name" } } });
  await page.keyboard.press(`${await mod(page)}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  const id = await spawnedId(page, 1);
  await expect(page.getByTestId("agent-line")).toBeVisible({ timeout: READY });
  await expect(page.getByTestId("agent-line")).not.toContainText("Gap title");
  // no exit yet: an exited tab shows no agent line
  await flood(page, id, { modes: MODES, pieces: ABOVE, tail: `TAIL-MARK\r\n${ASK}`, stay: true });

  await expect.poll(() => regionReply(page, id), { timeout: READY }).toBeTruthy();
  await expect(page.locator("aside").getByText("Gap title").first()).toBeVisible();
  await expect.poll(() => modeReplies(page, id), { timeout: READY }).toEqual(modesLeft(false));
  expect(await cursorReplies(page, id)).toHaveLength(1);
  await emit(page, `pty-exit:${id}`);
  await exited(page, id);
  await expect(tile(page, id)).toBeVisible();
  expect((await screen(page, id)).join("\n")).not.toMatch(TILE);
});

test("AC7, AC12: below the limit nothing is skipped or said, every query is answered, and the exit line is last", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await flood(page, id, { modes: MODES, pieces: BELOW, tail: `TAIL-MARK\r\n${ASK}\u001b` });

  await exited(page, id);
  const all = (await screen(page, id)).join("\n");
  expect(all).toContain("BEFORE-FLOOD");
  expect(all).toContain("TAIL-MARK");
  expect(all).not.toContain("đã bỏ qua");
  await expect(tile(page, id)).toHaveCount(0);
  await expect.poll(() => modeReplies(page, id), { timeout: READY }).toEqual(modesLeft(false));
  // the query stands twice and is answered twice: it was not in a skipped part
  expect(await cursorReplies(page, id)).toHaveLength(2);
  expect(await deviceReplies(page, id)).toHaveLength(2);
});

test("AC11: a skipped picture is not drawn and shows no data, and the notices of the skipped text still appear", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  // a picture is drawn in this tab, so that none for the skipped one says something
  await feed(page, id, "\u001b[2J\u001b[H" + fx.iipCells(small, 4, 2));
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);

  const picture = fx.iipCells(fx.png(3, 3), 4, 2);
  const cut = Math.floor(picture.length / 3);
  // one sequence over the guard's limit ("too big"), a replay mark ("not kept"), and a picture split in three
  const early = [fx.REPLAY_MARK, picture.slice(0, cut), picture.slice(cut, 2 * cut), picture.slice(2 * cut)];
  await flood(page, id, { modes: "\r\n", tooBig: SEQUENCE_LIMIT + 1024, early, pieces: ABOVE, tail: "TAIL-MARK\r\n" });

  await exited(page, id);
  const all = (await screen(page, id)).join("\n");
  expect(all).toMatch(GAP);
  expect(all).toContain(fx.LINE.tooBig);
  expect(all).toContain(fx.LINE.notKept);
  expect(all).not.toContain("1337;");
  expect(all).not.toContain(picture.slice(-24, -1));
  expect(all).not.toContain("AAAAAAAAAAAAAAAA");
  expect(await heldCount(page, id)).toBe(1);
});

for (const when of ["in the skipped part", "before the skip"]) {
  test(`AC9, AC12: with a scroll region set ${when} a shell gets a tile, the cursor stays, and no line is overwritten`, async ({ page }) => {
    await boot(page);
    const id = await spawnedId(page);
    // setting a region sends the cursor home; its bottom is below every line written here, so nothing scrolls inside it
    const region = "\u001b[3;12r";
    if (when === "before the skip") {
      await feed(page, id, `${region}READY-MARK`);
      await expect(rowsOf(page, id)).toContainText("READY-MARK", { timeout: READY });
    }
    const modes = when === "before the skip" ? "" : region;
    await flood(page, id, { modes, pieces: ABOVE, tail: "\r\nLINE-ONE\r\nLINE-TWO\r\nLINE-THREE\r\n" });

    await exited(page, id);
    await expect(tile(page, id)).toBeVisible();
    const rows = await screen(page, id);
    expect(rows.join("\n")).not.toMatch(TILE);
    // the filler repaints the row the cursor is on; the lines follow it directly
    const at = rows.indexOf("x".repeat(63));
    expect(rows.slice(at, at + 4)).toEqual(["x".repeat(63), "LINE-ONE", "LINE-TWO", "LINE-THREE"]);
  });
}

test("AC9: a region set in a full screen that the skipped part left again does not stay on the normal screen", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const { rows } = await grid(page, id);
  // leaving the full screen drops its region, so the normal screen never had one
  const modes = `${ALT}\u001b[5;10r\u001b[?1049l${ALT}`;
  await flood(page, id, { modes, pieces: ABOVE, tail: "\u001b[?1049l\u001bP$qr\u001b\\" });

  await exited(page, id);
  await expect.poll(() => regionReply(page, id), { timeout: READY }).toBe(`\u001bP1$r1;${rows}r\u001b\\`);
});

test("AC12: output and an exit that come while a resize holds the output end with the exit line", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await feed(page, id, "BEFORE-RESIZE\r\n");
  await expect(rowsOf(page, id)).toContainText("BEFORE-RESIZE", { timeout: READY });
  // the view holds output back from before it tells the host the new size: sending from inside that call is within the hold, with no timing
  await page.evaluate((id) => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any, options: any) => {
      const answer = invoke(cmd, args, options);
      if (cmd === "pty_resize" && args.id === id && !w.__sentInHold) {
        w.__sentInHold = true;
        w.__fake.emit(`pty-data:${id}`, "HELD-ONE\r\nHELD-TWO\r\n");
        w.__fake.emit(`pty-exit:${id}`, null);
      }
      return answer;
    };
  }, id);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width - 200, height: size.height - 120 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__sentInHold), { timeout: READY }).toBe(true);

  await exited(page, id);
  expect((await screen(page, id)).slice(-3)).toEqual(["HELD-ONE", "HELD-TWO", EXIT]);
});

test("a notice does not split a line whose rest still waits in the feed", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  // a picture too wide for the pane, so refused with a notice, and the start of a line in one piece; the rest of the line in the next
  await page.evaluate(
    ({ id, first }) => {
      const send = (text: string) => (window as any).__fake.emit(`pty-data:${id}`, text);
      send(first);
      send("WORLD\r\n");
    },
    { id, first: fx.iipPx(small, Math.ceil(g.paneW) + 200, 40) + "HELLO-" },
  );
  await expect.poll(async () => (await screen(page, id)).join("\n"), { timeout: READY }).toContain(fx.LINE.tooBig);
  expect(await screen(page, id)).toContain("HELLO-WORLD");
});

// IKE-419 / T6: the host skips, the page says so and confirms (docs/terminal-output-spec.md AC21 and the page's part of AC23, section 10).

const PASTE_MODE = "\u001b[?2004$p";
const BYTES = 12 * 1024 * 1024;
const pasteReplies = async (page: Page, id: string) => (await writes(page, id)).filter((d) => d.startsWith("\u001b[?2004;"));
const seen = async (page: Page) => (await callsTo(page, "pty_seen")).map((c) => c.args);

/** Makes `send` run inside the next resize of `id`, where the view holds output back, then resizes the window. */
async function duringResize(page: Page, id: string, send: (id: string) => void) {
  await page.evaluate(
    ({ id, send }) => {
      const w = window as any;
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any, options: any) => {
        const answer = invoke(cmd, args, options);
        if (cmd === "pty_resize" && args.id === id && !w.__sentInHold) {
          w.__sentInHold = true;
          new Function(`return (${send})`)()(id);
          // the hold's own timer is set after this call, so this one runs before the hold ends
          setTimeout(() => (w.__seenInHold = w.__fake.calls.filter((c: any) => c.cmd === "pty_seen").map((c: any) => c.args)), 0);
        }
        return answer;
      };
    },
    { id, send: send.toString() },
  );
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width - 200, height: size.height - 120 });
  await expect.poll(() => page.evaluate(() => !!(window as any).__sentInHold), { timeout: READY }).toBe(true);
}

for (const resizing of [false, true]) {
  test(`AC21: output the host skipped gives the line in its place and leaves its mode${resizing ? ", also during a resize, which holds no mark back" : ""}`, async ({
    page,
  }) => {
    await boot(page);
    const id = await spawnedId(page);
    // a few rows down, so that it is still on screen after the line has scrolled the terminal
    await feed(page, id, `1\r\n2\r\n3\r\n4\r\nBEFORE-SKIP\r\n${PASTE_MODE}`);
    await expect.poll(() => pasteReplies(page, id), { timeout: READY }).toEqual(["\u001b[?2004;2$y"]);
    // the state also asks for the cursor, and holds plain text, which the page must not take from it
    const send = (id: string) => {
      const fake = (window as any).__fake;
      fake.emit(`pty-skipped:${id}`, { bytes: 12 * 1024 * 1024, state: "\u001b[?2004hNOT-SHOWN\u001b[6n" });
      fake.emit(`pty-data:${id}`, "AFTER-SKIP\r\n\u001b[?2004$p");
      fake.emit(`pty-mark:${id}`, 7);
    };
    if (resizing) {
      await duringResize(page, id, send);
      await expect.poll(() => page.evaluate(() => (window as any).__seenInHold), { timeout: READY }).toEqual([{ id, n: 7 }]);
    } else await page.evaluate(`(${send.toString()})(${JSON.stringify(id)})`);

    await expect.poll(() => pasteReplies(page, id), { timeout: READY }).toEqual(["\u001b[?2004;2$y", "\u001b[?2004;1$y"]);
    // the last text written: what was written before it, the line too, is drawn with it
    const rows = await drawn(page, id, "AFTER-SKIP");
    const at = rows.findIndex((r) => GAP.test(r));
    expect(skippedMb(rows[at])).toBe(Math.round(BYTES / (1024 * 1024)));
    expect(rows).toContain("BEFORE-SKIP");
    expect(at).toBeGreaterThan(rows.indexOf("BEFORE-SKIP"));
    expect(rows.indexOf("AFTER-SKIP")).toBeGreaterThan(at);
    expect(rows.join("\n")).not.toContain("NOT-SHOWN");
    expect(await cursorReplies(page, id)).toHaveLength(1);
    await expect(tile(page, id)).toHaveCount(0);
    expect(await seen(page)).toEqual([{ id, n: 7 }]);
  });
}

test("AC21: a skip into a full screen gives a tile, and a sequence left open before it swallows nothing", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  // the text before the skip ends inside a title: what follows the skip must not become part of it
  await feed(page, id, "BEFORE-SKIP\r\n\u001b]0;half");
  await emit(page, `pty-skipped:${id}`, { bytes: BYTES, state: "\u001b[?1049h" });
  await feed(page, id, "AFTER-SKIP\r\n");
  await expect(rowsOf(page, id)).toContainText("AFTER-SKIP", { timeout: READY });
  await expect(tile(page, id)).toBeVisible();
  const all = (await screen(page, id)).join("\n");
  expect(all).not.toMatch(TILE);
  expect(all).not.toContain("BEFORE-SKIP");
});

test("AC21: each mark is confirmed once, with its number", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  for (const n of [3, 4, 5]) await emit(page, `pty-mark:${id}`, n);
  await feed(page, id, "LAST\r\n");
  await expect(rowsOf(page, id)).toContainText("LAST", { timeout: READY });
  expect(await seen(page)).toEqual([3, 4, 5].map((n) => ({ id, n })));
});

test("10.6: a closed tab ends its terminal, then detaches it", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await page.keyboard.press(`${await mod(page)}+w`);
  // the calls of this tab in the order made: the kill must not wait behind the detach
  const ends = () =>
    page.evaluate(
      (id) => (window as any).__fake.calls.filter((c: any) => (c.cmd === "pty_kill" || c.cmd === "pty_detach") && c.args.id === id).map((c: any) => c.cmd),
      id,
    );
  await expect.poll(ends, { timeout: READY }).toEqual(["pty_kill", "pty_detach"]);
});

/** A shell tab with the page's clock stopped: a retry comes only when the test moves the clock, so none is counted by chance. */
async function bootStopped(page: Page) {
  await page.clock.install();
  await boot(page);
  const id = await spawnedId(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  return id;
}
const marks = (id: string, ...numbers: number[]) => numbers.map((n) => ({ id, n }));

test("AC23b: a refused confirmation is sent again with the newest number until it is taken, and then no more", async ({ page }) => {
  const id = await bootStopped(page);
  await setFake(page, { seenRefusals: 2 });
  await emit(page, `pty-mark:${id}`, 1);
  await emit(page, `pty-mark:${id}`, 2);
  expect(await seen(page)).toEqual(marks(id, 1, 2));
  await page.clock.runFor(999);
  expect(await seen(page)).toEqual(marks(id, 1, 2));
  await page.clock.runFor(1);
  // once: the retry for mark 1 was given up with the newer mark
  expect(await seen(page)).toEqual(marks(id, 1, 2, 2));
  await page.clock.runFor(5000);
  expect(await seen(page)).toEqual(marks(id, 1, 2, 2));
});

const GONE = [
  { what: "the tab is closed", end: async (page: Page, _id: string) => page.keyboard.press(`${await mod(page)}+w`) },
  { what: "the program has ended", end: (page: Page, id: string) => emit(page, `pty-exit:${id}`) },
  { what: "the host is lost", end: (page: Page, id: string) => emit(page, "host-lost", { sessions: [id] }) },
];
for (const { what, end } of GONE) {
  test(`AC23b: a refused confirmation is sent again once a second, and no longer once ${what}`, async ({ page }) => {
    const id = await bootStopped(page);
    await setFake(page, { seenRefusals: 1000 });
    await emit(page, `pty-mark:${id}`, 1);
    expect(await seen(page)).toEqual(marks(id, 1));
    for (const times of [2, 3]) {
      await page.clock.runFor(1000);
      expect(await seen(page)).toHaveLength(times);
    }
    await end(page, id);
    if (what === "the tab is closed") await expect.poll(async () => (await callsTo(page, "pty_kill")).length, { timeout: READY }).toBeGreaterThan(0);
    await page.clock.runFor(5000);
    expect(await seen(page)).toEqual(marks(id, 1, 1, 1));
  });
}

/** The answer of the listen for `event` waits until `__release` is called: the listener is not registered before. */
const holdListen = (page: Page, event: string) =>
  page.addInitScript((event) => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    w.__release = release;
    w.__TAURI_INTERNALS__.invoke = (cmd: string, args: any, options: any) => {
      const answer = invoke(cmd, args, options);
      if (cmd !== "plugin:event|listen" || !String(args.event).startsWith(`${event}:`)) return answer;
      w.__held = true;
      return gate.then(() => answer);
    };
  }, event);

const SAVED = {
  session: JSON.stringify({ tabs: [{ id: "tab-live", title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1" }], active: 0 }),
  hostSessions: [{ session: "tab-live", pid: 777, desired: "running", observed: "running", argv: ["claude"], cwd: "/r/app" }],
};
for (const [call, fake] of [
  ["pty_spawn", {}],
  ["pty_attach", SAVED],
] as const) {
  for (const event of ["pty-data", "pty-exit", "pty-mark", "pty-skipped"]) {
    test(`AC23d: ${call} waits until the listener for ${event} is registered`, async ({ page }) => {
      await installTauri(page, fake as unknown as Fake);
      await holdListen(page, event);
      await page.goto("/");
      await expect.poll(() => page.evaluate(() => !!(window as any).__held), { timeout: READY }).toBe(true);
      // two frames: every other listener has answered and whatever followed them has run
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      expect(await callsTo(page, call)).toHaveLength(0);
      await page.evaluate(() => (window as any).__release());
      await expect.poll(async () => (await callsTo(page, call)).length, { timeout: READY }).toBeGreaterThan(0);
    });
  }
}
