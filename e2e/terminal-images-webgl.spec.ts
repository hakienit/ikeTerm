import { expect, test } from "@playwright/test";
import * as fx from "./fixtures/terminal-images";
import { READY, boot, draw, feed, grid, heldCount, layer, painted, setImages, small, spawnedId } from "./terminal-images-helpers";

// The other specs turn WebGL off (playwright.config.ts). The real app renders with it: a picture must survive the loss of its context.
// Own file because `test.use({ launchOptions })` forces a new worker and cannot sit in a describe (the same as e2e/webgl.spec.ts).
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test("a picture is still drawn after the WebGL context is lost", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const glCanvases = () =>
    page.evaluate((pane) => {
      const out: boolean[] = [];
      for (const c of document.querySelectorAll<HTMLCanvasElement>(`[data-pane="${pane}"] .xterm-screen canvas:not(.xterm-image-layer)`)) {
        const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
        if (gl) out.push(!gl.isContextLost());
      }
      return out;
    }, id);
  await expect.poll(glCanvases, { message: "no live WebGL canvas: the software renderer is not active", timeout: READY }).toContain(true);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBeGreaterThan(0);
  await page.evaluate((pane) => {
    for (const c of document.querySelectorAll<HTMLCanvasElement>(`[data-pane="${pane}"] .xterm-screen canvas:not(.xterm-image-layer)`)) {
      const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }, id);
  // the page falls back to the DOM renderer: no live WebGL canvas is left, and the picture is drawn again
  await expect.poll(async () => (await glCanvases()).includes(true), { timeout: READY }).toBe(false);
  await expect.poll(() => layer(page, id, g, { c0: 0, r0: 0, c1: 10, r1: 4 }).then((l) => l.inside), { timeout: READY }).toBeGreaterThan(0);
  expect(await heldCount(page, id)).toBe(1);
});

// IKE-357: the real app renders with WebGL. A tab that was open while the setting went off and on again must draw its next picture, with no reload:
// the new addon is loaded into a terminal that already has its renderer.
test("a picture is drawn in the same open tab after the setting is switched off and on again", async ({ page }) => {
  await boot(page);
  const id = await spawnedId(page);
  const g = await grid(page, id);
  const glLive = () =>
    page.evaluate((pane) => {
      for (const c of document.querySelectorAll<HTMLCanvasElement>(`[data-pane="${pane}"] .xterm-screen canvas:not(.xterm-image-layer)`)) {
        const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
        if (gl && !gl.isContextLost()) return true;
      }
      return false;
    }, id);
  await expect.poll(glLive, { message: "no live WebGL canvas: the software renderer is not active", timeout: READY }).toBe(true);
  // the first addon draws
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  await expect.poll(() => painted(page, id, g), { message: "the first picture is painted", timeout: READY }).toBeGreaterThan(0);
  // off, then on again: no reload, no new tab
  await setImages(page, false);
  await expect.poll(() => painted(page, id, g), { timeout: READY }).toBe(0);
  await setImages(page, true);
  await feed(page, id, "\u001b[2J\u001b[H");
  await draw(page, id, fx.iipCells(small, 10, 4));
  expect(await heldCount(page, id), "the addon holds the picture").toBe(1);
  await expect
    .poll(() => layer(page, id, g, { c0: 0, r0: 0, c1: 10, r1: 4 }).then((l) => l.inside), {
      message: "the picture is painted on the layer in the same tab, after off and on",
      timeout: READY,
    })
    .toBeGreaterThan(0);
});
