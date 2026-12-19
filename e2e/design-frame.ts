import { expect, type Locator, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { en } from "../src/lib/en";
import { callsTo, installTauri, type Fake } from "./mock";

/** Where the frames of the design canvas go (IKE-238). */
export const FRAMES = process.env.OUT ?? "docs/design/frames";

/**
 * Saves what the page shows as one frame of docs/design/index.html: a standalone HTML file with the app's DOM, linked to the app's
 * compiled CSS (kept once in `css/<hash>.css`, shared by the frames that have the same CSS), so the frame cannot drift from the app.
 * `id` is the frame's node id, as listed in docs/design/manifest.js.
 *
 * `shows` maps each flow id the frame is for to the control that flow uses: the frame is saved only when every one is on the screen,
 * and the ids are written into the file (`<meta name="shows">`), where scripts/design.mjs compares them with the manifest.
 */
export async function saveFrame(page: Page, id: string, shows: Record<string, Locator>) {
  for (const [flow, control] of Object.entries(shows)) {
    await expect(control.first(), `${id}: ${flow}`).toBeVisible();
    // a control below the fold of a scrolling page is brought into view: the frame keeps the scroll position
    await control.first().scrollIntoViewIfNeeded();
  }
  const shown = Object.keys(shows).sort().join(" ");
  const page_ = await page.evaluate(() => {
    // a typed value and a ticked box live in the element's properties, not in its markup
    document.querySelectorAll("input").forEach((i) => (i.setAttribute("value", i.value), i.toggleAttribute("checked", i.checked)));
    document.querySelectorAll("textarea").forEach((t) => (t.textContent = t.value));
    // a scrolled panel: the scroll position is kept in the frame, which sets it again when it loads
    document.querySelectorAll("*").forEach((e) => e.scrollTop > 0 && e.setAttribute("data-scroll-top", String(e.scrollTop)));
    const css = [...document.styleSheets]
      .map((s) => {
        try {
          return [...s.cssRules].map((r) => r.cssText).join("\n");
        } catch {
          return "";
        }
      })
      .join("\n");
    // a scripted app (xterm and the like) is not kept: the frame is the picture of one state
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll("script").forEach((n) => n.remove());
    // a canvas keeps its pixels in memory, not in its markup: each is replaced in the clone by an <img> of the same attributes that
    // holds them (the pictures of the terminal's strip and larger view). An empty or unreadable canvas stays as it is.
    const live = [...document.body.querySelectorAll("canvas")];
    body.querySelectorAll("canvas").forEach((copy, i) => {
      const c = live[i];
      if (!c.width || !c.height) return;
      let src = "";
      try {
        src = c.toDataURL("image/png");
      } catch {
        return;
      }
      const img = document.createElement("img");
      for (const a of copy.attributes) img.setAttribute(a.name, a.value);
      img.setAttribute("src", src);
      copy.replaceWith(img);
    });
    const root = document.documentElement;
    return { css, body: body.outerHTML, cls: root.className, style: root.getAttribute("style") ?? "" };
  });
  // the frames sit in docs/design/frames/: the app's fonts are found from the repo
  const css = page_.css.replaceAll('url("/node_modules/', 'url("../../../../node_modules/');
  const sheet = `${createHash("sha1").update(css).digest("hex").slice(0, 10)}.css`;
  mkdirSync(`${FRAMES}/css`, { recursive: true });
  writeFileSync(`${FRAMES}/css/${sheet}`, css);
  writeFileSync(
    `${FRAMES}/${id}.html`,
    `<!doctype html><html lang="en" class="${page_.cls}" style="${page_.style}"><head><meta charset="utf-8"><meta name="shows" content="${shown}"><link rel="stylesheet" href="css/${sheet}"><script src="../theme.js"></script></head>${page_.body}<script>document.querySelectorAll("[data-scroll-top]").forEach((e) => (e.scrollTop = +e.dataset.scrollTop));</script></html>`,
  );
}

/** The frames are in English: the app starts in English, as it does for a system in English. */
export const english = (page: Page) => page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));

/** The English of a Vietnamese label (the app's keys are Vietnamese), with `{name}` slots filled. */
export const t = (vi: string, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), en[vi] ?? vi);

/** The app, in English, on the mock Rust side, with its first Shell tab spawned. */
export async function bootApp(page: Page, fake: Fake = {}) {
  await english(page);
  await installTauri(page, fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
