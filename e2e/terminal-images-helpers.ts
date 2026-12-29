import { expect, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, type Fake } from "./mock";
import * as fx from "./fixtures/terminal-images";

/**
 * Page helpers of the picture specs (terminal-images.spec.ts and terminal-images-webgl.spec.ts). Docs: docs/terminal-images-spec.md 11.4 item 6 (the hook).
 * Not a spec: Playwright does not run it.
 */

export type Held = { tab: string; source: "program" | "pasted"; cols: number; rows: number; bytes: number; sha256: string | null };

export const READY = 15_000;
export const rowsOf = (page: Page, id: string) => page.locator(`[data-pane="${id}"] .xterm-rows`);
export const feed = (page: Page, id: string, text: string) => emit(page, `pty-data:${id}`, text);
export const small = fx.png(2, 2);

export async function hookReady(page: Page) {
  await expect
    .poll(() => page.evaluate(() => typeof (window as any).__ikeTermImages?.held === "function"), {
      message: "window.__ikeTermImages is not exposed (docs/terminal-images-spec.md 11.4 item 6)",
      timeout: READY,
    })
    .toBe(true);
}
export async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: READY }).toBeGreaterThan(0);
  await hookReady(page);
}
export async function spawnedId(page: Page, n = 0) {
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: READY }).toBeGreaterThan(n);
  return (await callsTo(page, "pty_spawn"))[n].args.id as string;
}
export const held = (page: Page, tab?: string) => page.evaluate((t) => (window as any).__ikeTermImages.held(t) as Held[], tab);
export const total = (page: Page, tab?: string) => page.evaluate((t) => (window as any).__ikeTermImages.total(t) as number, tab);
/** What the addon itself stores for a tab (the DEV hook `addon(tab)`): its picture count and its `storageUsage` converted to bytes (the hook gives units of 10^6 bytes); null without an addon. */
export const addonStats = (page: Page, id: string) =>
  page.evaluate((t) => {
    const a = (window as any).__ikeTermImages.addon(t) as { pictures: number; usage: number } | null;
    return a && { pictures: a.pictures, usage: a.usage * 1e6 };
  }, id);
export const heldCount = async (page: Page, tab?: string) => (await held(page, tab)).length;
export const isMac = (page: Page) => page.evaluate(() => navigator.platform.startsWith("Mac"));
/** The app's modifier: ⌘ on macOS, Ctrl+Shift elsewhere. */
export const mod = async (page: Page) => ((await isMac(page)) ? "Meta" : "Control+Shift");
export const pictureKey = async (page: Page) => ((await isMac(page)) ? "Meta+Shift+O" : "Control+Shift+O");

/** Columns, rows and the cell size in CSS pixels, and where the screen is. The size is the last one the page told the host. */
export type Grid = { cols: number; rows: number; cellW: number; cellH: number; paneW: number; paneH: number; x: number; y: number };
export async function grid(page: Page, id: string): Promise<Grid> {
  const last = (await callsTo(page, "pty_resize")).filter((c) => c.args.id === id).at(-1) ?? (await callsTo(page, "pty_spawn")).find((c) => c.args.id === id)!;
  const { cols, rows } = last.args as { cols: number; rows: number };
  const dom = await page.evaluate((pane) => {
    const s = document.querySelector(`[data-pane="${pane}"] .xterm-screen`) as HTMLElement;
    const r = s.getBoundingClientRect();
    return { w: parseFloat(s.style.width), h: parseFloat(s.style.height), x: r.x, y: r.y };
  }, id);
  return { cols, rows, cellW: dom.w / cols, cellH: dom.h / rows, paneW: dom.w, paneH: dom.h, x: dom.x, y: dom.y };
}

/** What the picture layer holds: `box` is in cells; `inside` counts non-transparent pixels in it, `outside` those more than 2 px away from it. */
export type Layer = { painted: number; inside: number; outside: number; samples: number[][]; width: number };
export async function layer(
  page: Page,
  id: string,
  g: Grid,
  box?: { c0: number; r0: number; c1: number; r1: number },
  points: [number, number][] = [],
): Promise<Layer> {
  return page.evaluate(
    ({ pane, g, box, points }) => {
      const c = document.querySelector(`[data-pane="${pane}"] canvas.xterm-image-layer`) as HTMLCanvasElement | null;
      const empty = { painted: 0, inside: 0, outside: 0, samples: points.map(() => [0, 0, 0, 0]), width: 0 };
      if (!c || !c.width || !c.height) return empty;
      const w = c.width;
      const h = c.height;
      const data = c.getContext("2d")!.getImageData(0, 0, w, h).data;
      const x0 = box ? box.c0 * g.cellW : 0;
      const y0 = box ? box.r0 * g.cellH : 0;
      const x1 = box ? box.c1 * g.cellW : 0;
      const y1 = box ? box.r1 * g.cellH : 0;
      let painted = 0;
      let inside = 0;
      let outside = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] === 0) continue;
          painted++;
          if (!box) continue;
          if (x >= x0 && x < x1 && y >= y0 && y < y1) inside++;
          else if (x < x0 - 2 || x >= x1 + 2 || y < y0 - 2 || y >= y1 + 2) outside++;
        }
      const samples = points.map(([px, py]) => {
        const i = (Math.floor(py) * w + Math.floor(px)) * 4;
        return [data[i], data[i + 1], data[i + 2], data[i + 3]];
      });
      return { painted, inside, outside, samples, width: w };
    },
    { pane: id, g: { cellW: g.cellW, cellH: g.cellH }, box, points },
  );
}
export const painted = async (page: Page, id: string, g: Grid) => (await layer(page, id, g)).painted;
export const isRed = (px: number[]) => px[0] > 150 && px[1] < 100 && px[2] < 100 && px[3] > 200;
export const isBlue = (px: number[]) => px[2] > 150 && px[0] < 100 && px[1] < 100 && px[3] > 200;

/** How many times the text shows in the pane's rows (a line is shorter than a row, so none wraps). */
export async function times(page: Page, id: string, text: string) {
  const all = await rowsOf(page, id).evaluate((el) => el.textContent ?? "");
  return all.replaceAll("\u00a0", " ").split(text).length - 1;
}
export const writes = async (page: Page, id: string) => (await callsTo(page, "pty_write")).filter((c) => c.args.id === id).map((c) => c.args.data as string);

/** Sends the DA1 query and waits for the core's answer: everything fed before it has been parsed. Returns what was typed back before that answer. */
export async function probe(page: Page, id: string, text: string) {
  const before = (await writes(page, id)).length;
  await feed(page, id, text + fx.QUERY.da1);
  await expect
    .poll(async () => (await writes(page, id)).slice(before).includes(fx.DA1_REPLY), { timeout: READY, message: "the DA1 reply never came back" })
    .toBe(true);
  const typed = (await writes(page, id)).slice(before);
  return typed.slice(0, typed.indexOf(fx.DA1_REPLY));
}
/** Prints a unique line and waits until it shows: everything fed before it has been parsed and drawn. */
let seq = 0;
export async function barrier(page: Page, id: string, text = "") {
  const mark = `~b${++seq}~`;
  await feed(page, id, `${text}\r\n${mark}`);
  await expect(rowsOf(page, id)).toContainText(mark, { timeout: 30_000 });
}
/**
 * Draws one picture and waits until it is decoded. The hook lists it before that, with 0 bytes: a click on it then opens
 * nothing, and `total` counts the least charge for it instead of its size.
 */
export async function draw(page: Page, id: string, text: string) {
  const n = await heldCount(page, id);
  await feed(page, id, text);
  await expect
    .poll(async () => (await held(page, id)).map((p) => p.bytes > 0), { timeout: READY, message: "the picture was not listed and decoded" })
    .toEqual(Array(n + 1).fill(true));
}

/** The screen's point of cell (col, row), for the mouse. */
export const point = (g: Grid, col: number, row: number) => ({ x: g.x + col * g.cellW, y: g.y + row * g.cellH });

export async function newShellTab(page: Page, n: number) {
  await page.keyboard.press(`${await mod(page)}+t`);
  await page.getByRole("option", { name: "Shell" }).first().click();
  return spawnedId(page, n);
}

/** Shows the tab `boot()` opened. The "go to tab n" key is a menu key of the desktop shell, so the sidebar row is clicked: the first tab has no repo. */
export async function showFirstTab(page: Page, id: string) {
  await page.locator("aside").first().getByRole("button", { name: "Không thuộc repo", exact: true }).click();
  await expect(page.locator(`[data-pane="${id}"]`)).toBeVisible();
}

/** Pastes one image file into a pane, as the browser's paste event does. */
export async function paste(page: Page, id: string, bytes: Uint8Array, type = "image/png", size?: number) {
  await page
    .locator(`[data-pane="${id}"] .xterm-helper-textarea`)
    .first()
    .evaluate(
      (el, a) => {
        const data = new DataTransfer();
        const file = new File([new Uint8Array(a.bytes)], "image", { type: a.type });
        if (a.size) Object.defineProperty(file, "size", { value: a.size });
        data.items.add(file);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      },
      { bytes: [...bytes], type, size },
    );
}
export const sent = (page: Page, cmd: string) =>
  page.evaluate((c) => (window as any).__fake.sent.filter((s: any) => s.cmd === c) as { cmd: string; type: string; size: number; b64: string | null }[], cmd);
export const strip = (page: Page, id: string) => page.locator(`[data-pane="${id}"]`).getByRole("button", { name: /^Mở ảnh đã dán/ });
export const view = (page: Page) => page.getByRole("dialog", { name: "Ảnh" });
/** The canvas of the larger view: its size, how many pixels are not transparent, and the pixel in the middle. */
export const viewImage = (page: Page) =>
  view(page)
    .getByRole("img", { name: "Ảnh" })
    .evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let opaque = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) opaque++;
      const m = (Math.floor(c.height / 2) * c.width + Math.floor(c.width / 2)) * 4;
      return { width: c.width, height: c.height, opaque, centre: [...d.slice(m, m + 4)] };
    });
/** Decodes a PNG given as base64 in the page: its size and the pixel in the middle. */
export const pngInfo = (page: Page, b64: string) =>
  page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    return { width: bmp.width, height: bmp.height, centre: [...g.getImageData(Math.floor(bmp.width / 2), Math.floor(bmp.height / 2), 1, 1).data] };
  }, b64);

/** The Settings switch of AC35, changed through the page like the owner does. */
export async function setImages(page: Page, on: boolean) {
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("searchbox", { name: "Tìm cài đặt" }).fill("Hiện ảnh trong terminal");
  const sw = settings.getByRole("switch", { name: "Hiện ảnh trong terminal" });
  await expect(sw).toBeVisible({ timeout: READY });
  if ((await sw.isChecked()) !== on) {
    await sw.click();
    await settings.getByRole("button", { name: "Lưu", exact: true }).click();
    await expect.poll(async () => (await callsTo(page, "save_config")).at(-1)?.args.patch.terminalImages, { timeout: READY }).toBe(on);
  }
  await settings.getByRole("button", { name: "Quay lại" }).click();
  await expect(settings).toHaveCount(0);
}

/** The pty-data of a stream built inside the page, in pieces (a 20 MB string is not sent through the protocol). */
export async function feedStream(page: Page, id: string, s: fx.Stream, piece = 1_000_000) {
  await page.evaluate(
    ({ id, s, piece }) => {
      const send = (t: string) => (window as any).__fake.emit(`pty-data:${id}`, t);
      send(s.head);
      for (let left = s.count; left > 0; left -= piece) send(s.fill.repeat(Math.min(piece, left)));
      send(s.tail);
    },
    { id, s, piece },
  );
}
