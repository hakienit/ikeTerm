# IKE-343 S0 spike record (2026-12-18)

**Verdict: FAIL against the 11.2 pass condition** (item 1 peer, item 3 Unicode placeholders). The beta addon draws kitty pictures placed at the cursor, but it does not implement Unicode placeholders (`U=1`), and it needs a beta core (`@xterm/xterm` 6.1.0-beta.340), not the 6.0.0 the app ships.
**Recommendation: fall back to the stable `@xterm/addon-image` 0.9.0 (inline image + SIXEL on the 6.0.0 core).** AC1, AC4, AC6, AC20 and AC36 go; AC5 stays. See "Recommendation".

## What was tested (and what was not)

- PM decision (2026-12-18, relayed by the EM): run the spike on the beta PAIR, `--no-save`, nothing into `package.json` or `package-lock.json`.
- **This spike tested the beta addon on the beta core. It did NOT test the 6.0.0 core the app ships** (the beta addon does not load on 6.0.0: see item 1). Adopting a beta core for the whole app is a separate PM decision.
- Installed with `npm install --no-save --ignore-scripts @xterm/xterm@6.1.0-beta.340 @xterm/addon-image@0.10.0-beta.335` **in a scratch directory outside the repo** (not in the repo's `node_modules`: the install, even with `--no-save`, would have replaced the repo's xterm 6.0.0). So the repo's `node_modules` and both package files were never touched. Before and after: `shasum -a 256 package.json package-lock.json` identical (`package.json` 42fc8d81...535d, `package-lock.json` 905d7180...8edb), and `npm ls @xterm/xterm` in the repo still shows `6.0.0`. The scratch install is deleted at the end.
- `@xterm/addon-webgl` 0.19.0 is the repo's own copy, read by path (not reinstalled).
- Browser: Playwright 1.64.1, headless Chromium 156.0.8078.4. WebGL run: `--use-angle=swiftshader --enable-unsafe-swiftshader` (as `e2e/webgl.spec.ts`); DOM run: no `webgl` addon loaded. Every item ran in both; results below are the same in both unless a row says otherwise. WebGL really was active (a `webgl2` canvas existed) and `addon-webgl` 0.19.0 loaded beside the beta core with no console error (only SwiftShader "GPU stall" performance warnings).
- Page: `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` (CSP `<meta>` identical to `src-tauri/tauri.conf.json` `app.security.csp`, checked by string compare; no CDN). The CSP blocks inline script, so the driver is inert `text/plain` inside the page and the runner evaluates it through CDP; the driver's own imports are same-origin dynamic `import()`. The runner serves the page and the packages through `page.route` on `http://spike.test/` and aborts any other host.
- **Network:** every run recorded the page's requests: only the page, its stylesheet and the module files of the packages (served by the route); **zero** requests to any other host (`blocked: []` in every run), no download event, no CSP violation event, no page error.
- `docs/ui-sandbox/claude-kitty-capture*` does not exist (step 0b not captured), so (b) used the synthetic sequence only.
- Not run: addon 0.9.0 (never installed), a real Claude Code, Windows, Linux, WebKit, Firefox, the real app.

## Item 1: the package (npm registry metadata, written down BEFORE the install)

| Field | `@xterm/addon-image@0.10.0-beta.335` | `@xterm/xterm@6.1.0-beta.340` | `@xterm/addon-image@0.9.0` (fallback) |
| ----- | ------------------------------------ | ----------------------------- | ------------------------------------- |
| dist-tags | `beta` (`latest` is 0.9.0) | `beta` (`latest` is 6.0.0) | `latest` |
| peerDependencies | `@xterm/xterm: ^6.1.0-beta.340` | none | none declared |
| dependencies | none | none | none |
| install scripts | none (`start`, `package`, `prepackage`, `prepublishOnly`) | none (many dev scripts; no `preinstall`/`install`/`postinstall`/`prepare`) | none (same four) |
| license | MIT | MIT | MIT |
| dist.integrity | `sha512-7iGE2455YETmJF+BePQthrC9MKdeMHZ+usY9j4G/U8l8wu7bCukgvAsWu0y1vQYW8UN1s6GQFOESqEhdvVwuew==` | `sha512-lZcQAUI/CRT5MktEUmmEOo+MIDSEJjuHB2FxNNyJocr9jX114w2r5NL+xgTmCUmXE3YvzC79OnXOvBkLfVs8Gw==` | `sha512-oYWA8/QAr5/Emwl1xL7WCoOqeG3IZfpzEz/OVq1j4Oi9934TQmHiyubClikRf0D/jL3JNiNuz/Lsqx0kXQ02BA==` |
| dist.unpackedSize | 879160 B (installed 908 KB; `lib/addon-image.mjs` 81414 B, wasm inlined as base64) | 4749653 B (installed 4892 KB) | 718554 B |

- **Peer:** all 335 betas of 0.10 need `@xterm/xterm ^6.1.0-beta.N`; none accepts 6.0.0. Loaded on the repo's 6.0.0 core, the beta addon throws at `loadAddon`: `e._core._inputHandler._parser.registerApcHandler is not a function`. So **item 1 peer: FAIL.**
- **Grep** (`eval(`, `new Function`, `import(`, `sendBeacon`, `http`, `fetch(`, `XMLHttpRequest`, `WebSocket`, plus `importScripts`, `new Worker`, `file:`, `createObjectURL`, `Blob`) over addon `lib/`, `src/`, `typings/`, and the 6.1 core `lib/xterm.mjs`:
  - `eval(`, `new Function`, `import(`, `sendBeacon`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `new Worker`, `importScripts`, `file:`: **0 hits** in the addon and in the 6.1 core.
  - `http`: addon: only comment/doc URLs (`bellard.org`, `sw.kovidgoyal.net`, `iterm2.com`, `stackoverflow.com`, `github.com`). Core: 1 comment URL, and 2 hits of one `["http:","https:"].includes(url.protocol)` check on a parsed URL (no request).
  - `Blob`: addon builds `Blob`s from decoded image bytes (kitty store, IIP, SIXEL output). `createObjectURL`: 1 hit, a fallback used only when `window.createImageBitmap` is missing (an `<img>` fed by a `blob:` URL; the CSP allows `blob:` images).
  - `WebAssembly.Module(base64)` runs the SIXEL and base64 decoders from bytes inlined in the file: needs `wasm-unsafe-eval`, which the CSP already has (no violation).
  - The addon uses core internals: `_core._inputHandler._parser.registerApcHandler / registerDcsHandler / registerOscHandler`, `_core.coreService.triggerDataEvent`, `_core.input`.
  - It writes `windowOptions.getWinSizePixels/getCellSizePixels/getWinSizeChars = true` into the terminal options when `enableSizeReports` is on (default).
  - Result: **no network, eval, `new Function` or dynamic `import(` path; no policy violation: PASS.**
- The 6.1 core also differs from 6.0.0 in these ways found here: it has a **public** `term.parser.registerApcHandler`, and it **answers `CSI > q` / `CSI > 0 q`** with `ESC P > | xterm.js(6.1.0-beta.340) ESC \` (names only xterm.js, so AC5's "no kitty/ghostty name" still holds; the 6.0.0 core was not run here).

## Table of results (same in WebGL and DOM unless noted)

| Item | Result | Evidence |
| ---- | ------ | -------- |
| (a) kitty direct `a=T,f=100,t=d,c=10,r=4` (also a 184 KB base64 PNG in 45 chunks with `m=1`) | **PASS** both renderers | Layer pixels over the 10x4 cells: 5120 (WebGL) / 5376 (DOM; cell is 8.4 px wide); 0 outside. The 45-chunk picture drew the same. Reply typed back with `q=0`: `ESC _ G i=7;OK ESC \`. Resize to 5 columns keeps the picture clipped to 5 columns (2560 px); back to 80 restores it. |
| (b) kitty Unicode placeholders `U=1` + `U+10EEEE` cells with row/column diacritics, colour = id | **FAIL** both renderers | The addon has no `U=1` or `U+10EEEE` code. Its `parseKittyCommand` reads only the keys `a o t d f i I s v x y w h X Y c r m q C z p` (read in `src/kitty/KittyGraphicsTypes.ts`); `U` is not among them and unknown keys are skipped silently. Test with the cursor on row 10: `a=T,U=1` draws the picture **where it was transmitted** (rows 10 to 13) and **moves the cursor** (to row 13); the placeholder cells then written on rows 0 to 3 get **0** picture pixels (5120 WebGL / 5376 DOM sit on rows 10 to 13). The other order (`a=t`, then `a=p,U=1`) was run with the cursor on row 0: it also draws at the cursor, moves it, and replies `OK` twice (a real virtual placement would draw nothing and not move the cursor). The cells stay in the buffer as ordinary text: `getSelection()` returns them (`selectionHasPUA: true`). Orphan placeholder cells with no transmission **draw a visible glyph** (a screenshot differs from a blank one, both renderers): a guard rule that blanks them after a reload is needed (11.1 decision 5). |
| (c) IIP `OSC 1337;File=inline=1;width=10;height=4` | **PASS** | 3200 px (WebGL) / 3528 (DOM) inside 10x4, 0 outside. `width=100;height=30` (more cells than the 80x24 grid): **not fitted** (canvas 800x400, clipped by the grid, cursor ends on the last row) so decision 11 applies: the veto handler must refuse it with the AC22 line. `width=500;height=500`: nothing drawn, no line, cursor not moved (not drawn; probably the 6,000,000 `pixelLimit`: 500x500 cells is about 32 Mpx). `width=auto` on a 1600x400 picture: **fitted to the grid width** (640x160, 80 cols). |
| (d) SIXEL `"1;1;2;2#0;2;100;0;0#0~~` | **PASS** | A 2x2 picture at the cursor; a 60x30 one over 8x2 cells. |
| (e) kitty `t=f`, `t=t`, `t=s` with the base64 path `/etc/hosts` | **PASS (safe)** | Nothing drawn, no request, no file read (a browser has no file API and the code says `TODO: Support file-based transmission modes`). With `q=0` it types back only `ESC _ G i=<id>;EINVAL:unsupported transmission medium ESC \`: no path, no payload byte. That text has lowercase words, so it does not match AC28's pattern; with the guard's `q=2` nothing is typed. Same for `a=q` with `t=f`. |
| (f) IIP `inline=0` (and `inline` absent) | **PASS** | Nothing drawn, no download event, no request, nothing typed back. |
| (g) other `1337` keys | **PASS with one note** | `SetMark`, `SetUserVar=`, `CurrentDir=`, `RemoteHost=`, `RequestAttention=`, `ClearScrollback`, `Copy=`, `StealFocus`, an unknown key, and `MultipartFile=`/`FilePart=`/`FileEnd` as single sequences: nothing drawn, nothing printed, nothing typed. **`ReportCellSize` types back** `ESC ] 1337 ; ReportCellSize=16.000;8.000;1.000 ESC \` (numbers only; not a kitty reply: AC28's pattern does not cover it). **A full multipart picture (`MultipartFile`, two `FilePart`, `FileEnd`) is drawn**: the veto handler must refuse the three multipart forms (11.3 already says so). |
| (h) SIXEL painting past its declared raster (`"1;1;10;6` then 200 px wide) | **PASS** | Clipped to the declared 10x6 (60 px drawn). |
| (i) kitty `o=z` zlib bomb | **FAIL for the addon alone; mitigated only by the guard** | The addon accepts `o=z` and decompresses with no cap: 48.9 KB expanded to 50.3 MB, 195.7 KB expanded to **201.3 MB** (renderer RSS 82 to 659 MB, WebGL; 82 to 462 MB, DOM), and the picture was drawn. A 32 MB `kittySizeLimit` bounds only the compressed side. The design refuses every `o` key in the guard (11.3 S3): that refusal is not tested here (the guard does not exist yet). |

Further hostile checks (11.2 item 6):

| Check | Result |
| ----- | ------ |
| 20000x20000, valid 1-bit PNG (49 KB), kitty | **Drawn** (decoded fully, 1.0 s); the addon's `pixelLimit` (set to 6,000,000) is applied to the **scaled** picture after the decode, so it did not protect the decode. The guard's IHDR check (11.3 item 4) is needed. |
| 20000x20000 header-only PNG / raw `f=24 s=20000 v=20000` with no data, kitty | `EINVAL:image rendering failed` typed back with `q=0`; nothing drawn or stored. |
| 20000x20000, IIP (valid and header-only) | Refused before decode (`console.warn: IIP: image dimension issue 20000x20000`), nothing drawn, no line, nothing typed. |
| 20000x20000 SIXEL raster | Refused by the decoder (`console.warn: SIXEL: error while decoding image - Error: image exceeds memory limit`). |
| `CSI > q` | **Answered** by the 6.1 core: `ESC P > | xterm.js(6.1.0-beta.340) ESC \` (also for `CSI > 0 q`). |
| 20 MB APC `ESC _ G` + `A`s, no end, then `AFTER` | The core does not recover: `AFTER` is swallowed until an `ESC`; after `ESC \` the next text shows. (Addon aborts at once: control data over 512 bytes; heap +1.8 MB.) |
| Well-formed kitty APC (`a=T,f=100;` + 40 MB of base64), no end | The addon buffers it: renderer RSS +43 MB until the terminator; `AFTER` swallowed. The guard's 8 MiB cut (11.3) is needed. |
| 3000 kitty chunks of 4 KiB with `m=1` (11.7 MB), then an empty final `m=0,q=2` | The pending transmission is held (`pending: 1`) and counts in `storageUsage` as **0**. **The empty final chunk does NOT free it**: it ends the transmission and the addon stores the 8.8 MB of decoded junk as a kept original (`storedImages: 1, 8.79 MB`), still outside `storageUsage`, until `reset()`. Same for `a=T` and `a=t` starts. 11.3's fallback applies: the guard must hold a transmission's chunks itself and forward them only at the last one. |
| Plain `a=q` (11.2 item 6) | Types back only `ESC _ G i=<id>;OK ESC \` (with a payload, with a raw-RGB payload, and with none); draws nothing, stores nothing. With `q=2` nothing is typed. The error text of the `t=f/t/s` case is shown in row (e). |
| Veto handlers registered after the addon (`registerOscHandler(1337)`, `registerDcsHandler({final:"q"})`) | `true` **stops the store**: IIP and SIXEL draw nothing, `storageUsage` delta 0; `false` lets them draw. The addon's handler still receives every byte (484 and 56 bytes counted), i.e. it may still decode (11.14 holds). The handler gets the whole payload (484 and 56 characters). **Also**: the 6.1 core's public `registerApcHandler({final:"G"})` registered after the addon vetoes a kitty picture the same way (`true`: nothing drawn, no store). |

## Surface for T8, AC9 and AC23 (items 7 and 8)

- `getImageAtBufferCell(x, y)`: x in columns, y in **absolute buffer rows** (`baseY + row`); returns an `HTMLCanvasElement` or `undefined`. It returns a **new full-size canvas copy on every call** (never the same object twice: `sameObjectTwice: false`), so 11.1 decision 13's "tell distinct pictures apart by the returned object" does not work; key by position or by the canvas content. Cost: 200 hits on an 800x400 picture took 8.6 ms (WebGL) / 87 ms (DOM, 840x420); a miss is about free. `extractTileAtBufferCell(x, y)` also exists.
- `storageUsage`: MB (float, `getUsage()`); counts the **drawn (scaled) canvas**, not the original: a 160x80 PNG placed on 10x4 cells counts 0.02 MB.
- `storageLimit`: MB, getter and setter (default 128). **Lowering it evicts at once (synchronously, 0.1 to 0.6 ms) and oldest first**: five 1 MB pictures, limit set to 2.5: usage 5.243 to 2.097 MB, the three oldest gone, the two newest kept. (PASS for 11.1 decision 6's way of evicting.)
- `showPlaceholder`: boolean getter and setter. `onImageAdded`: event. `reset()`, `dispose()`.
- `pixelLimit`, `sixelSizeLimit`, `iipSizeLimit`, `kittySizeLimit`, `sixelPaletteLimit`: **constructor options only** (no setters). Defaults: `pixelLimit` 16,777,216, the three size limits 33,554,432 bytes, `storageLimit` 128, `sixelPaletteLimit` 4096.
- Unplaced kitty transmissions (`a=t`) and the original payload of every displayed kitty picture are kept in the addon's own kitty store (at most 256 entries, each up to `kittySizeLimit`), **outside `storageUsage`**. They are freed when the picture scrolls out of the 1000-line scrollback (8 pictures: held, then 0 after 1500 lines), but an unplaced `a=t` is kept with no line to tie it to (3 entries held after a run that sent one; I read its release only through `reset()`, not separately). So 11.12 item 9 holds: the guard should refuse `a=t` with no placement, or count them.
- The README says images on the alternate screen are erased on every buffer switch.
- Layer (item 8): a `<canvas class="xterm-image-layer-top">` (2D) inside `.xterm-screen`, `position: absolute`, `z-index: 0`, same size as the screen; beside it the core's `xterm-link-layer`. It is the **same element with WebGL and with the DOM renderer** (a screenshot differs from a blank one in both, so it is visible over the WebGL canvas). After `webglAddon.dispose()` the picture stays and a new one draws (the layer is re-measured: 640 to 672 px wide).

## T6 (item 9): 16 empty terminals

| | no addon | with addon |
| - | - | - |
| JS heap after GC (3 runs each) | 4.8 MB | 5.1 to 5.2 MB (+0.3 to +0.4 MB) |
| renderer RSS | 125 MB | 127 MB |
| timers started in 3 s idle | 1 `setTimeout` | 1 `setTimeout` (same) |

The addon starts no timer and adds under 1 MB per 16 terminals at idle: **eager loading is fine** (11.1 decision 6's 32 MB ceiling is not close). Caveat: the SIXEL and base64 decoders are WebAssembly created on first use, not counted at idle.

Not run: the kitty `a=d` deletes, animation (`a=f`), `a=c` composition, and kitty modes other than the ones listed; `CSI > q` on the 6.0.0 core.

## Pass condition (11.2), item by item

| Must hold | Result |
| --------- | ------ |
| Peer met by xterm 6.0.0 | **FAIL** (needs `^6.1.0-beta.340`) |
| MIT, no install script, no dependency | PASS |
| No network, `eval`, `new Function`, `import(` in `lib/` | PASS (0 hits) |
| No policy violation under the copied CSP | PASS |
| Item 2 draws | PASS (on the beta core) |
| Item 3 draws (synthetic sequence) | **FAIL** (no `U=1` support) |
| Item 3 for the bytes of 0b | not run (no capture) |
| Item 6: file/temp/shm draw nothing, no request, only a fixed error | PASS |
| Item 6: IIP `inline=0` saves nothing | PASS |
| Item 6: a `true` from a veto handler stops the store | PASS |
| All of the above under WebGL and DOM alike | PASS (identical) |

Verdict: **FAIL**.

## Recommendation

**Fall back to the stable `@xterm/addon-image` 0.9.0** on the 6.0.0 core (11.2 "On a fail of item 2, 3 or the kitty part of 6", and section 5).

- Why: the only thing the beta pair adds is kitty graphics. Placed at the cursor it works, but Unicode placeholders do not, and Unicode placeholders are what Claude Code is described as sending (spec 11.2 item 3; **not verified: step 0b has no capture**). The cost is a beta core under every terminal, with a parser-internals-based addon and an unbounded `o=z` decode and no pre-decode pixel check for kitty (all of which the guard would have to wrap).
- AC1, AC4, AC6, AC20, AC36 are deleted with a note in the ticket; AC5 stays; the fallback sets no variable and `claude_launch` is not changed; Claude Code's own pictures will not show (AC2, AC3 and the pasted picture are not affected).
- The facts above that carry over to the fallback design: the veto handler works for IIP and SIXEL; `inline=0` is safe; an IIP asking for more cells than the grid is not fitted (refuse it); SIXEL past its raster is clipped; `getImageAtBufferCell` copies the canvas; `storageLimit` evicts at once, oldest first.
- Not run: 0.9.0 itself. If the PM picks the fallback, run this same page against 0.9.0 + 6.0.0 (item 1 on 0.9.0, then items (c) to (h), the veto, `storageLimit`, the surface): the page's `base` switch and the runner support it with a changed install path. The step 0b capture would still decide whether any kitty picture is wanted later.
- If the PM wants kitty anyway, the minimum is: the beta pair; a guard that refuses `o`, `a=t` without placement, `t` other than `d`, and holds chunks itself; an IHDR check before the addon decodes; and a way to draw Unicode-placeholder pictures that the addon does not have (own code, or wait for the upstream addon).

## PM must decide

1. Fall back to 0.9.0 (recommended), or keep going on the beta pair and accept (i) a beta core for the whole app, (ii) no placeholder support.
2. Whether the EM captures step 0b first: if Claude Code does not send `U=1` the beta could show its pictures; the capture costs one manual run.

## How it was run

Scratch install (outside the repo): `npm install --no-save --ignore-scripts @xterm/xterm@6.1.0-beta.340 @xterm/addon-image@0.10.0-beta.335` in an empty directory with its own `package.json`; the runner below maps `/nm/xterm/`, `/nm/addon-image/` to it and `/nm/webgl/` to the repo's `node_modules/@xterm/addon-webgl/`, and `/nm600/xterm/` to the repo's 6.0.0. Run one at a time: `node run.mjs [test,test] [webgl,dom]` (no arguments: everything; `idle`: T6). The runner and the page are not committed; edit the paths at its top. Runner source (the test driver is inside the page):

```js
import { createRequire } from "node:module";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, extname } from "node:path";
const REPO = "/Users/ikeha/Documents/AI/ikeTerm";
const SCR = "/private/tmp/claude-501/s/142204188892/scratchpad";
const require = createRequire(REPO + "/package.json");
const { chromium } = require("playwright");
const HTML = REPO + "/docs/ui-sandbox/2026-12-18-terminal-images-spike.html";
const MAP = {
  "/nm/xterm/": SCR + "/pkgs/node_modules/@xterm/xterm/",
  "/nm/addon-image/": SCR + "/pkgs/node_modules/@xterm/addon-image/",
  "/nm/webgl/": REPO + "/node_modules/@xterm/addon-webgl/",
  "/nm600/xterm/": REPO + "/node_modules/@xterm/xterm/",
  "/nm600/addon-image/": SCR + "/pkgs/node_modules/@xterm/addon-image/",
};
const MIME = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const only = process.argv[2] ? process.argv[2].split(",") : null;
const renderers = process.argv[3] ? process.argv[3].split(",") : ["webgl", "dom"];

function rssMB() { // renderer + gpu processes under the browser
  const out = execSync("ps -axo pid=,ppid=,rss=,command=").toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
  return Math.round(out.filter((m) => m[4].includes("--type=renderer") && m[4].includes("ms-playwright")).reduce((a, m) => a + +m[3], 0) / 1024);
}
const requests = [];
async function newPage(browser) {
  const ctx = await browser.newContext({ acceptDownloads: false });
  const page = await ctx.newPage();
  const logs = { console: [], pageerror: [], requests: [], downloads: [], crash: false, blocked: [] };
  page.on("console", (m) => logs.console.push(m.type() + ": " + m.text().slice(0, 300)));
  page.on("pageerror", (e) => logs.pageerror.push(String(e.message).slice(0, 300)));
  page.on("download", (d) => logs.downloads.push(d.suggestedFilename()));
  page.on("crash", () => (logs.crash = true));
  page.on("request", (r) => logs.requests.push(r.method() + " " + r.url().slice(0, 120)));
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== "spike.test") { logs.blocked.push(u.href.slice(0, 120)); return route.abort(); }
    if (u.pathname === "/" || u.pathname === "/index.html") return route.fulfill({ body: readFileSync(HTML), contentType: "text/html" });
    for (const [pre, dir] of Object.entries(MAP)) if (u.pathname.startsWith(pre)) { const f = join(dir, u.pathname.slice(pre.length)); if (existsSync(f)) return route.fulfill({ body: readFileSync(f), contentType: MIME[extname(f)] || "application/octet-stream" }); }
    logs.blocked.push("404 " + u.pathname); return route.fulfill({ status: 404, body: "" });
  });
  await page.exposeFunction("__rss", () => rssMB());
  await page.goto("http://spike.test/");
  const driver = await page.evaluate(() => document.getElementById("driver").textContent);
  await page.evaluate(driver);
  return { ctx, page, logs };
}
const launchBase = ["--enable-precise-memory-info", "--js-flags=--expose-gc"];
const results = {};
if (process.argv[2] === "idle") {
  const out = [];
  for (let round = 0; round < 3; round++) for (const addon of [false, true]) {
    const browser = await chromium.launch({ args: launchBase });
    const { ctx, page, logs } = await newPage(browser);
    const r = await page.evaluate(([a]) => spike.idle(16, a), [addon]);
    out.push({ ...r, rssMB: rssMB(), errs: logs.pageerror.length, blocked: logs.blocked.length }); await ctx.close(); await browser.close();
  }
  writeFileSync(SCR + "/results-idle.json", JSON.stringify(out, null, 1)); console.log(JSON.stringify(out));
  process.exit(0);
}
for (const renderer of renderers) {
  const args = renderer === "webgl" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", ...launchBase] : launchBase;
  const browser = await chromium.launch({ args });
  console.error("browser", browser.version(), renderer);
  const { page: p0, ctx: c0 } = await newPage(browser);
  const names = await p0.evaluate(() => spike.names());
  await c0.close();
  for (const name of names) {
    if (only && !only.includes(name)) continue;
    if (name === "q_on_600" && renderer === "webgl") continue;
    const { ctx, page, logs } = await newPage(browser);
    const r0 = rssMB(); let res;
    try { res = await Promise.race([page.evaluate(([n, rd]) => spike.run(n, rd), [name, renderer]), new Promise((_, j) => setTimeout(() => j(new Error("timeout 120s")), 120000))]); } catch (e) { res = { runnerError: String(e.message).slice(0, 300) }; }
    const r1 = rssMB();
    let extra = {};
    if (["a_kitty_direct", "b_kitty_placeholder", "b2_orphan_placeholders"].includes(name)) {
      try {
        const clip = await page.evaluate(() => { const r = document.querySelector("#t .xterm-screen").getBoundingClientRect(); const c = spike.cell(); return { x: r.x, y: r.y, width: c.w * 10, height: c.h * 4 }; });
        const withIt = await page.screenshot({ clip });
        await page.evaluate(async () => { const t = spike.S.term; t.write("\x1bc\x1b[?25l"); if (spike.S.img) spike.S.img.reset(); await new Promise((r) => setTimeout(r, 300)); });
        const blank = await page.screenshot({ clip });
        extra.screenshotDiffersFromBlank = !withIt.equals(blank);
      } catch (e) { extra.shotErr = String(e.message).slice(0, 100); }
    }
    try { extra = { ...extra, ...(await page.evaluate(() => ({ gl: (() => { const c = document.querySelectorAll("#t canvas").length; return c; })(), canvases: [...document.querySelectorAll("#t canvas")].map((c) => c.className) }))) }; } catch {}
    results[renderer + "/" + name] = { res, rssMB: [r0, r1], logs: { ...logs, requests: logs.requests.filter((x) => !/spike\.test\/(nm|nm600)\//.test(x) && !/spike\.test\/$/.test(x)), nRequests: logs.requests.length }, extra };
    await ctx.close();
  }
  await browser.close();
}
writeFileSync(SCR + "/results-" + (only ? only.join("+") : "all") + "-" + renderers.join("+") + ".json", JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1).slice(0, 6000));
```

Cleanup: the scratch install directory was deleted; `test-results/` was never created; the repo's `node_modules`, `package.json` and `package-lock.json` are unchanged.

---

# S0' (0.9.0 on 6.0.0) (2026-12-18)

**Verdict: FAIL against the 11.2 S0' pass condition**, on four must-hold items: item 9 (SIXEL size bombs, the veto cannot bound them), item 10 (the shared `windowOptions` keeps answering size queries after the addon is disposed, and the grep lists reply forms outside AC28's), and item 2 (the sequence as written draws nothing without `size=`). The IIP draw, the veto, the anchor, `inline=0`, the other keys and the APC cases pass under WebGL and DOM.
**Recommendation: 0.9.0 is usable for the inline image protocol (IIP) only, but step G waits for the architect's answer on item 10 (a filter or an AC28 change, and a `windowOptions` rule) and on the `size=` decision; SIXEL is not built until the architect decides how to bound its decode (a veto cannot, see item 9).** The PM decides after that. Nothing in this section was changed in `src/`, `package.json`, `package-lock.json` or the repo's `node_modules`.

## What was tested (and what was not)

- Shipped pair: the repo's own `node_modules/@xterm/xterm` 6.0.0 and `@xterm/addon-webgl` 0.19.0, read by path (not reinstalled, not changed). Addon: `@xterm/addon-image@0.9.0`, installed with `npm install --ignore-scripts --save-exact @xterm/addon-image@0.9.0` in a scratch folder **outside the repo** (`<scratchpad>/s0prime`, its own `package.json`). This follows the task (the repo's own xterm), not 11.2 step 2 (which would also install xterm into the scratch folder): the repo's copy is the one the app ships.
- Repo untouched: `shasum -a 256` before and after, identical: `package.json` 42fc8d81e95f5d5bcab280f27f31582e883b14597013d0879689ede159fe535d, `package-lock.json` 905d7180b7ff54b6d713dc73eb8c8bdfb99afbe02da26d940ad06d4c591edb8c (`package.json` carries another ticket's uncommitted change, unchanged by this step). `npm ls @xterm/xterm @xterm/addon-image` in the repo: only `@xterm/xterm@6.0.0`.
- Browser: Playwright 1.64.1, headless Chromium 156.0.8078.4. WebGL: `--use-angle=swiftshader --enable-unsafe-swiftshader` (as `e2e/webgl.spec.ts`), `webgl2` canvas present; DOM: no webgl addon. Flags `--enable-precise-memory-info --js-flags=--expose-gc`. Page: `docs/ui-sandbox/2026-12-18-terminal-images-spike.html` (same CSP `<meta>` as before, no CDN; this step added the `s*_`/`z_` tests and the design's addon options `DESIGN`: `pixelLimit` 6000000, `sixelSizeLimit` and `iipSizeLimit` 8388608, `storageLimit` 134.2 (= 2 x 64 MiB in the addon's unit, 10^6 bytes), `enableSizeReports` and `showPlaceholder` true).
- 160 test runs (each in a fresh page and context, one at a time). In every run: 0 requests to any host other than the route that serves the page and the packages, 0 blocked requests, 0 downloads, 0 CSP violation events, 0 crashes. 12 page errors, all one kind (see item 9, "JPEG").
- Memory: JS heap by `performance.memory` (sampled every 10 ms), renderer RSS by `ps` over the renderer processes of this run's own browser only (found by a marker flag; sampled every 40 ms from the write's start to its callback). The RSS polling is coarse and V8 may delay collecting garbage, so a peak is "at least" what is shown; the GPU process of the swiftshader run is listed apart.
- Not run: a real Claude Code, Windows, Linux, WebKit, Firefox, the real app (a Tauri WebView), the page guard (it does not exist yet), the step 0b capture. Width in pixels larger than the grid (`width=2000px`) was not run (only cells and `auto`). The `sixelw_*` sweep and the first `z_imagesize` run were DOM only (`z_imagesize` was repeated under WebGL with the same result); the `windowOptions` tests make plain terminals with no renderer addon, so they do not depend on the renderer.

## Item 1: the package (npm registry, recorded BEFORE the install)

| Field | `@xterm/addon-image@0.9.0` | Equal to 11.2 step 1? |
| ----- | -------------------------- | --------------------- |
| peerDependencies | **none declared** (the field is absent) | n/a |
| dependencies | none | yes |
| scripts | `start`, `package`, `prepackage`, `prepublishOnly` (no `preinstall`, `install`, `postinstall`) | yes: no install script |
| license | MIT (LICENSE file too) | yes |
| dist.integrity | `sha512-oYWA8/QAr5/Emwl1xL7WCoOqeG3IZfpzEz/OVq1j4Oi9934TQmHiyubClikRf0D/jL3JNiNuz/Lsqx0kXQ02BA==` | yes |
| dist.unpackedSize | 718554 B | yes |
| installed | `lib/addon-image.mjs` 61966 B, `lib/addon-image.js` 79399 B, two source maps, `src/`, `typings/`; `npm install` added exactly 1 package | |
| wasm | two modules inlined as base64 in the `.mjs`: the base64 decoder 654 B and the SIXEL decoder 11196 B (no separate `.wasm` file); needs `wasm-unsafe-eval`, which the CSP has | |

- **Peer: PASS with a note.** The package declares no peer, so the range proves nothing. What is shown: it loads on 6.0.0 and runs (`loadAddon` returns, no error). The addon reads core internals (`_core._inputHandler._parser.registerDcsHandler / registerOscHandler`, `_core._inputHandler.onRequestReset`, `_core.coreService.triggerDataEvent`, `_core._inputHandler._curAttrData`, `_core._themeService`): a core change can break it with no declared range. Pin both versions.
- **Loads beside webgl 0.19.0: PASS.** No console error (only SwiftShader "GPU stall" warnings), no CSP violation, no page error, WebGL and DOM.
- **Grep of `lib/` (`.mjs` and `.js`) and `src/`:** `eval(`, `new Function`, `import(`, `sendBeacon`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `new Worker`, `file:`: **0 hits.** `http`: 1 hit in `lib` (a comment URL, `bellard.org`), 3 comment URLs in `src`. `Blob` 1 and `createObjectURL` 1: the IIP path builds a `Blob` from the decoded bytes, and uses `URL.createObjectURL` only when `window.createImageBitmap` is missing (the CSP allows `blob:` images). `WebAssembly`: the two inline modules. **PASS.**
- **Every reply path and handler** (grep of `lib/` and `src/`): `registerCsiHandler`: `CSI ? h`, `CSI ? l` (both only toggle SIXEL scrolling, `?80`), `CSI c` (DA1), `CSI ! p`, `CSI ? S` (XTSMGRAPHICS); `registerEscHandler`: `ESC c`; `registerDcsHandler`: `q` (SIXEL); `registerOscHandler`: 1337. It also hooks `onRender`, `onResize`, `buffer.onBufferChange`, `onRequestReset` and one `registerMarker`. **`triggerDataEvent` is called in one place (`_report`)**, used only by DA1 and XTSMGRAPHICS; there is no other typing path (no `.input(`, `.paste(`, `.write(`). **There is no `ReportCellSize` and no multipart (`MultipartFile`, `FilePart`, `FileEnd`) code in 0.9.0** (the beta had both). Replies: item 10.

## Table of results (same in WebGL and DOM unless noted; px counts differ because the DOM cell is 8.4 px wide)

| Item | Result | Evidence |
| ---- | ------ | -------- |
| 2 IIP `File=inline=1;width=10;height=4` **literal (no `size=`)** | **draws NOTHING** | Both renderers. `IIPHandler.put` aborts when `size` is absent or 0. This is the 11.2 sequence as written. |
| 2 IIP with the exact decoded byte count `File=size=<n>;inline=1;width=10;height=4` | **PASS** | 3200 px (WebGL) / 3528 (DOM) inside the 10x4 box, 0 outside; the picture takes 10 x 3 cells (aspect kept: 100x50 source drawn 80x40 / 84x42), `storageUsage` +0.0128 / +0.0141. A `size=` smaller or larger than the real byte count: nothing drawn. **Item 2's first case FAILS as written and passes only when the program sends `size`.** Whether the programs that print pictures send `size` was not checked here (not verified): a program that omits it draws nothing. |
| 2 `width=100;height=30` in 80x24 | **not fitted, drawn past the grid** | Canvas 800x400 (WebGL) / 840x420 (DOM), i.e. 100 columns, in an 80-column grid; the layer is 640 / 672 px wide so it is clipped; the cursor ends on the last row and the buffer scrolled by 1 row (WebGL) / 3 rows (DOM). Decision 11 / AC8: the veto must refuse it with the AC22 line (as in the beta). |
| 2 `width=auto` on 1600x400 | fitted to the grid width | 640x160 (WebGL) / 672x168 (DOM), 80 columns. |
| 2 `width=500px;height=500px` | drawn | With `preserveAspectRatio=1` (default): 500x250, `storageUsage` 0.5. With `preserveAspectRatio=0`: 500x500, `storageUsage` **1.0 exactly (500 x 500 x 4 = 10^6 bytes)**: AC23's check (100 pictures of 500x500 px) holds. |
| 2 `width=500;height=500` (cells) | nothing drawn | Over `pixelLimit` (6 Mpx); no line, cursor not moved. |
| 2 multipart (`MultipartFile`, two `FilePart`, `FileEnd`) **no veto** | **nothing drawn** | 0.9.0 has no multipart code (the beta drew it). The veto still refuses the three forms (`true`: nothing; verified below). |
| 3 SIXEL `"1;1;2;2#0;2;100;0;0#0~~` | **PASS** | A 2x2 picture (4 px). The SIXEL decoder is created asynchronously: every SIXEL test first drew this control (4 px) so a silent drop is not read as a refusal. Also a 60x30 picture over 8x2 cells. |
| 3 SIXEL past its declared raster (`"1;1;10;6` then 200 px wide) | clipped | 60 px drawn = 10x6. |
| 4 IIP `inline=0`, `inline` absent, `name=…;inline=0` | **PASS** | Nothing drawn, `storageUsage` +0, no download event, no request, nothing typed. Positive control (same exact `size=`, `inline=1`, with and without `name=`): 1600 px drawn. |
| 5 other OSC 1337 keys (`SetMark`, `SetUserVar=`, `CurrentDir=`, `RemoteHost=`, `RequestAttention=`, `ClearScrollback`, `Copy=`, `StealFocus`, unknown key, `File=` with no `:`, `MultipartFile=`, `FilePart=`, `FileEnd`, empty) | **PASS** | Nothing drawn, printed or typed. |
| 5 `ReportCellSize` | **PASS** | Nothing typed, **with no veto and with a veto**: 0.9.0 has no handler for it. 11.3 and AC28 list `ReportCellSize=<n>;<n>[;<n>]` as a form to allow; with 0.9.0 it never occurs. |
| 6 veto `true` (registered after the addon): IIP, `MultipartFile`, `FilePart`, `FileEnd`, the whole multipart set, SIXEL | **PASS** | `drawn` 0 and `storageUsage` delta 0 for each (with a positive control: `false` lets the IIP and the SIXEL draw: 3200 / 1800 px, +0.0128 / +0.0072). The handler sees the whole payload (IIP 493 chars, SIXEL 56, `FilePart` 235). |
| 6 veto, strict form: `true` unless `File=…inline=1…` (a try/catch returns `true`) | **PASS** | `ReportCellSize`, `ReportCellSize=?`, `SetMark`, `Copy=`, `MultipartFile=`, an unknown key: nothing typed, nothing drawn. A valid `File=size=…;inline=1` still draws (3200 / 3528 px); `inline=0` draws nothing. The error path was not exercised (no error was thrown). |
| 6 the anchor | **PASS** | `baseY + cursorY` read inside the handler: rows 0, 23 (last row), 50 (after 50 scrolled lines), 23 with a 500x500 picture (the buffer scrolled 31 rows during the write) for IIP, and 0 / 23 for SIXEL. `getImageAtBufferCell(cursorX, thatRow)` after the write's callback returned the picture in all 6 cases, both renderers. A row recomputed after the write also hit a cell of the picture here, but only because the picture is 3 rows tall: use the in-handler row. |
| 6 bytes and time of one read | recorded | Canvas `width x height x 4` equals the `storageUsage` delta in bytes, **exactly**, in all 6 cases (12800 / 14112 / 1000000 / 7200). One read: 0.1 to 0.5 ms (WebGL and DOM), a miss about 0. |
| 7 `storageLimit` | recorded | Unit **10^6 bytes**, 4 bytes per drawn pixel; number getter and setter; accepts 0.5 to 1000 (outside: `RangeError`). Five 500x500 pictures (1 MB each) then `storageLimit = 2.5`: **evicted at once** (setter 0 to 0.2 ms), usage 5.0 to 2.0, **oldest first** (3 oldest gone, 2 newest kept). The addon has **no picture-count cap**: 300 tiny pictures were all held (usage 0.307). AC23's 256-picture cap must come from ikeTerm's budget. |
| 8 idle memory, 16 terminals (3 runs each) | recorded | JS heap after GC: 5.0 MB without, 5.2 MB with the addon (+0.2 MB). Timers in 3 s idle: 1 `setTimeout` with and without. RSS 96 to 107 MB without, 112 to 127 MB with (+7 to +20 MB, noisy: the two WebAssembly modules are created per terminal). Eager loading is fine. |
| 11 the surface | recorded | See "Surface". |
| 12 unterminated IIP (`ESC ] 1337;File=size=100;inline=1:` + 20 MB of `A`, then `\r\nAFTER`) | recorded | **`AFTER` is swallowed** (until a BEL or `ESC \`; after BEL the next text shows). JS heap +1.4 MB (WebGL) / +1.7 MB (DOM). With `size=8388608` in the header: JS heap peak +2.4 MB (WebGL) / +1.7 MB (DOM), RSS +9 to +15 MB; still swallowed; nothing drawn. The page guard's 8 MiB cut is the only thing that ends the swallow. |
| APC (kitty) given to 6.0.0 + this addon | **PASS** | Direct `a=T`, `U=1`, `a=q`, `t=f`, 256-byte chunks with `m=1`: nothing drawn, nothing printed, nothing typed, no `storageUsage`. An unterminated APC swallows the text up to the next `ESC` (a BEL does **not** end it; `ESC \` or any `ESC` does, and the next escape sequence then runs). 20 MB with no end: heap -0.4 MB, RSS unchanged. 3000 chunks of 4 KiB with `m=1`: heap +0 MB, RSS unchanged. |

## Item 6, 10, 13 and the extra checks

**Item 10, replies** (bytes as typed to `onData`, `ESC` = 0x1b). Terminal with the addon, 80x24 (DOM and WebGL differ only in the pixel size):

| Query | Reply | Note |
| ----- | ----- | ---- |
| `CSI > q`, `CSI > 0 q` | none | On 6.0.0 nothing answers it: no product name (AC5 holds). |
| `CSI c`, `CSI 0 c` | `ESC[?62;4;9;22c` | **The addon overrides DA1** (VT220, SIXEL, charsets, colour). The core alone says `ESC[?1;2c`. Numbers only, but **not in AC28's list**, and it tells programs that SIXEL is supported. |
| `CSI > c` | `ESC[>0;276;0c` | The core's own, with or without the addon. |
| `CSI 6 n` | `ESC[1;1R` | The core's own. |
| `CSI 14 t`, `CSI 16 t`, `CSI 18 t` | `ESC[4;384;640t`, `ESC[6;16;8t`, `ESC[8;24;80t` (DOM: `…;672t`) | `windowOptions` `getWinSizePixels`, `getCellSizePixels`, `getWinSizeChars` are all **true** after the addon loads. |
| `CSI ? 1;1 S`, `CSI ? 1;1;0 S` | `ESC[?1;0;256S` (both) | read palette size |
| `CSI ? 1;4 S` | `ESC[?1;0;4096S` | max palette |
| `CSI ? 2;1 S` | `ESC[?2;0;640;384S` | read canvas size (the grid in px) |
| `CSI ? 2;4 S` | `ESC[?2;0;2449;2449S` | max geometry = the square root of `pixelLimit` |
| `CSI ? 1;3;256 S` / `CSI ? 1;3;5000 S` / `CSI ? 1;3 S` | `ESC[?1;0;256S` / `ESC[?1;2S` / `ESC[?1;2S` | set palette: only 256 (the default) was sent, so no change was observed; **by the source** a value up to 4096 changes the terminal's palette limit until RIS or `CSI ? 1;2 S`; an out-of-range value gets `ESC[?1;2S` (observed) |
| `CSI ? 2;3;800;600 S`, `CSI ? 2;3;99999;99999 S` | `ESC[?2;2S` | set geometry: refused (action error) |
| `CSI ? 3;1 S` (ReGIS) | `ESC[?3;1S` | item error |
| `OSC 1337 ReportCellSize` | none | not implemented |

- Every reply matches `ESC [ [?>=]? digits and ; letter`; none names a product (checked by pattern against `kitty|ghostty|iterm|wezterm|xterm|konsole|foot|alacritty`: 0 hits). **PASS for AC5 and for "numbers only".** For AC28 the architect must add the DA1 answer (`ESC[?62;4;9;22c`), the palette-set forms that carry no value (`ESC[?1;2S`, `ESC[?2;2S`, `ESC[?3;1S`; AC28's `CSI ? <n> ; <s> ; <v…> S` needs a value), and drop `ReportCellSize`.
- **SHARED `windowOptions` (a finding, FAIL for a terminal built without its own `windowOptions`).** xterm's default `windowOptions` is one object shared by every `Terminal`; the addon writes the three flags into it. In a clean page: a terminal with no addon is silent to `CSI 14/16/18 t`; once **any** terminal loads the addon, **every other terminal that took the default** answers (the one made before it, the one made after it), **and the default stays poisoned for the page's life**: after the addon and its terminal are disposed, a new default terminal still answers. A terminal that never had an addon and was created with its own `windowOptions: {}` stays silent in all of these cases (made before the addon loaded, made after, and made after the addon and its terminal were disposed). **A terminal with its own `{}` whose OWN addon was disposed keeps answering** (`ESC[4;136;360t`, `ESC[6;17;9t`, `ESC[8;8;40t`): the flags the addon wrote into that object stay on after `dispose()`, so the disposed-addon case of 11.2 item 10 **FAILS**. With `enableSizeReports: false` the own object stays `{}` and the terminal is silent. The tests use plain terminals with no renderer addon, so the result does not depend on the renderer. **So: every `Terminal` the app builds must pass `windowOptions: {}` (a default one is poisoned for the page's life), and the code that disposes the addon must also reset that terminal's three flags (or the app builds the addon with `enableSizeReports: false` and answers the size queries itself).**

**Item 9, size bombs** (options of step 4; 3 runs each; "grow" = renderer RSS at its peak between the write's start and its callback; JS heap peak in brackets; WebGL then DOM):

| Bomb | Drawn | Renderer growth (peak) | Result |
| ---- | ----- | ---------------------- | ------ |
| IIP 20000x20000, valid 1-bit PNG (65 KB base64) | nothing | 0 to 1 MB (heap +0.4) | PASS: refused from the PNG header before any decode |
| IIP 20000x20000 PNG, header only | nothing | 0 | PASS |
| IIP 7000x7000 JPEG (288 KB) | nothing | 0 to 5 MB (heap +0.9 to +1.0) | PASS |
| the same with a `SOF1` marker (`FF C1`) | nothing | 0 to 5 MB | PASS: the addon's JPEG reader only knows `C0` and `C2`, so it reads size 0x0 and refuses |
| **JPEG with a 16x16 EXIF thumbnail (a real small JPEG, 761 B) in `APP1` and a real `SOF0` 60000x60000** (812 B in all; the thumbnail is 16x16, not 160x120, and has its own `SOF0`) | **nothing** | **0** | **PASS:** the addon's reader skips `APP1` by its length (it does not descend into the thumbnail), so it sees 60000x60000 and refuses; nothing is decoded. Also with `SOF1`: refused. |
| a JPEG whose `SOF1` 7000x7000 is followed by a small `SOF0` | nothing | 0 to 6 MB | the addon reads the small size and passes it on; **Chrome cannot decode it** and rejects: `InvalidStateError: The source image could not be decoded` reaches the page as an **uncaught rejection** (12 page errors in all, this one kind). Nothing drawn. Record: a file the addon accepts and the browser refuses raises an unhandled rejection in the page. |
| IIP header `size=2000000000` | nothing | 0 | PASS (over `iipSizeLimit`) |
| IIP with `size=8388608` and 11.2 M chars of junk | nothing | +21 to +25 MB (heap +11) | PASS (< 64 MiB) |
| SIXEL raster `"1;1;20000;20000` | nothing | 0 to 1 MB | PASS (`image exceeds memory limit`) |
| SIXEL, 9 MB of data | nothing | +11 to +12 MB | PASS (`too much data, aborting` at 8 MiB) |
| **SIXEL with no raster attributes, 20000 px wide, 67 bands (8 Mpx, 670 bytes of data)** | **nothing** (`image exceeds memory limit`) | **+103 to +175 MB (WebGL), +102 to +155 MB (DOM); heap peak 130 to 250 MB** | **FAIL (> 64 MiB)** |
| the same, narrower and longer: 4000 px wide x 300 bands; 1500 px wide x 1000 bands (two runs each, DOM) | nothing | +203 to +245 MB (heap peak 177 MB); +180 to +300 MB (heap peak 316 to 616 MB) | **FAIL** |

- **Why a veto cannot be the check:** the addon's SIXEL handler decodes while the sequence streams (every active DCS handler gets each `put`), and the veto sees the payload only at the end. A veto of the 5.9 Mpx x 5 case shows it: nothing drawn, `storageUsage` 0, yet the renderer grew +23 to +25 MB (heap +24). The bound has to be set before the data reaches the addon (the page guard, or the addon's options), or SIXEL is not built.
- A SIXEL **inside** the limits also peaks high when it is wide: unsized, 20000 px wide x 5 / 20 / 40 bands (0.6 / 2.4 / 4.8 Mpx, all drawn): peak +7 / +34 to +41 / +100 to +107 MB (heap +6 / +72 / +112); a raster-declared 2400x2460 (5.9 Mpx, drawn): +47 to +53 MB (heap +24). So the peak depends on the width as well as the pixel count.
- **Several 5.9 Mpx SIXELs (raster `"1;1;2400;2460`, 4 KB each) in ONE `term.write`, peak read before the write callback** (record only): 1 picture +47 to +53 MB; **5 pictures +165 to +175 MB** (usage 118.08 = 5 x 23.6, under the 134.2 limit; GPU process +250 MB under swiftshader); **10 pictures: WebGL +235 to +281 MB, DOM +173 to +260 MB (5 of the 6 runs above 192 MiB)** (the addon's `storageLimit` evicted down to 5 pictures during the same write; 40 KB of input). By 11.2 this is above 192 MiB, so the architect adds a per-write SIXEL cap before G (if SIXEL is built).
- **A payload over `PAYLOAD_LIMIT` (10,000,000 UTF-16 units) skips our handler and the addon still draws it.** A valid 7.7 MB PNG (10,245,344 base64 chars, `size=` within 8 MiB), veto `true`: **0 handler calls, picture drawn (+0.41 MB)**; with a 5.76 M-char payload the handler is called (5,763,490 chars seen) and a `true` stops it. A 10,001,000-char payload with the veto: 0 calls (9,999,000 chars: 1 call). 5 M emoji (10 M units) after a valid header: 0 calls, nothing drawn. The addon registers through the streaming interface, so xterm's string-handler limit does not apply to it. **The page guard's 8 MiB cut (in characters, below 10,000,000) is the only gate for a payload that long.**

**Item 13, the budget escapes** (record only; the expectation in 11.2 was "yes" for both):

| Case | `getImageAtBufferCell` at the anchor | `storageUsage` | Picture |
| ---- | ------------------------------------ | -------------- | ------- |
| (a) a space printed over the top-left cell, same write or a later one | **undefined** (that cell's tile is gone) | **keeps its bytes** (0.0128 / 0.0141) | still drawn, 29 of 30 cells |
| (a) `EL 0` from the top-left cell (`ESC [ H ESC [ K`) | undefined | keeps its bytes | 20 of 30 cells |
| (a) four full rows of spaces over it | undefined everywhere | **keeps its bytes** | not drawn; the bytes stay counted (how long was not run; the scroll-out row below shows a picture's bytes go when it leaves the scrollback) |
| (a) `ED 2`, `DL` | undefined | **0** | gone |
| (a) a second IIP drawn over the same cells | returns the second | one picture's bytes only (the first left the storage) | the second |
| (b) alternate buffer: draw, then `CSI 30 S` | undefined | **0** | gone (also in the normal buffer) |
| (b) the picture scrolled out of the 1000-line scrollback | undefined | **0** | gone |

So the anchor lookup returns `undefined` in (a) while the bytes stay counted, and in (b) both are gone. **The two cases cannot be told apart by the lookup alone**: a budget that zeroes an entry when its anchor misses leaks the bytes in (a) until scroll-out; one that never zeroes it leaks in (b). `storageUsage` itself is the addon's authoritative total (it drops in (b) at once).

**Surface** (item 11; names and units for F2 and QA): `ImageAddon` options `enableSizeReports`, `pixelLimit` (pixels, default 16,777,216), `storageLimit` (10^6 bytes, default 128), `showPlaceholder`, `sixelSupport`, `sixelScrolling`, `sixelPaletteLimit` (default 256, max 4096), `sixelSizeLimit` (default 25,000,000), `iipSupport`, `iipSizeLimit` (default 20,000,000; in `size=` bytes). **There is no kitty option.** Members: `storageLimit` (get/set), `storageUsage` (read, 10^6 bytes), `showPlaceholder` (get/set), `getImageAtBufferCell(x, y)` (x in columns, **y an absolute buffer row**; returns an `HTMLCanvasElement` or `undefined`), `extractTileAtBufferCell(x, y)` (an 8x16 tile), `reset()`, `dispose()`. **`onImageAdded` does not exist.** The limits have no setters (constructor only). `getImageAtBufferCell` returns **a new copy on every call for an IIP picture** (`sameObjectTwice: false`) but **the same canvas object for a SIXEL picture** (`true`): do not mutate or keep what it returns, and do not tell pictures apart by object identity. Layer: one `<canvas class="xterm-image-layer">` (2D, `position: absolute`, `z-index: auto`) inside `.xterm-screen`, created on the first picture, the same element under WebGL and DOM (the WebGL canvas and the core's `xterm-link-layer` are its siblings). A resize to 5 columns clips the picture to 5 columns (the layer shrinks to 40 px) and back to 80 restores it. After `webglAddon.dispose()` the picture stays (the layer is re-measured: 640 to 672 px) and a new picture draws.

## Pass condition (11.2 S0'), item by item

| Must hold, under WebGL and DOM | Result |
| ------------------------------ | ------ |
| Item 1: loads on 6.0.0 with no error; MIT; no install script, no dependency; grep clean; no policy violation; metadata equals step 1 | **PASS** (the package declares no peer, so "the range includes 6.0.0" is not provable; it loads and runs) |
| Item 2's first case draws | **FAIL as written** (`File=inline=1;width=10;height=4` draws nothing); draws with `size=<exact bytes>`. Decision for the architect and the PM |
| Item 3's first case draws | **PASS** |
| Item 4 saves, offers and types nothing | **PASS** |
| Item 5: other keys nothing; `ReportCellSize` nothing with the veto | **PASS** (0.9.0 has no `ReportCellSize`) |
| Item 6: `true` stops IIP, each multipart form and SIXEL; the anchor returns the picture | **PASS** |
| Item 9: nothing drawn for a bomb over 6 Mpx, none grows the renderer by more than 64 MiB | **FAIL: the SIXEL with no raster attributes (+100 to +300 MB, nothing drawn); the veto cannot prevent it.** Every IIP bomb and the raster-declared SIXEL bombs pass |
| Item 10: no product name; numbers only; the second and the disposed terminal silent; the grep lists no reply path outside AC28's forms | no product name: PASS. Numbers only: PASS. Second terminal silent: PASS only with its own `windowOptions: {}`, FAIL with the default. Disposed one silent: **FAIL** (the flags stay on after `dispose()`). Grep: **FAIL as written**: the addon types DA1 `ESC[?62;4;9;22c` and the valueless `ESC[?1;2S`, `ESC[?2;2S`, `ESC[?3;1S`, which AC28 does not list (`ReportCellSize` does not exist in 0.9.0). By 11.2 "On a fail of item 5 or 10": the architect adds a filter on `onData` for that reply, or widens AC28, before G |

Verdict: **FAIL** (items 2, 9 and 10 as marked). By 11.2: item 9: the SIXEL protocol is not built until the design adds a bound; items 5 and 10: the architect adds the `onData` filter or widens AC28 before G; in every case the EM tells the PM.

## What the PM or the architect must decide

1. **SIXEL:** do not build it (`sixelSupport: false`: the DCS handler is then not registered and the core ignores the DCS; by the source, not run), or the architect designs a bound that acts before the data reaches the addon (the page guard reading the raster attributes, or a much lower `pixelLimit`, which also shrinks every IIP picture), plus a per-write cap (10 x 5.9 Mpx in one write peaked above 192 MiB). A veto in `registerDcsHandler` cannot do it.
2. **IIP without `size=`** draws nothing in 0.9.0. Accept it (not verified which programs send `size`), or the guard adds `size` to a header that lacks it (not designed here).
3. **An inline image asking for more cells than the grid** is drawn past it (clipped). AC8's refusal with the AC22 line is needed, as in the beta.
4. **Windows and WebView:** the whole result is from headless Chromium 156. The Tauri WebView on macOS (WebKit) and Windows (WebView2, Chromium) were not run; 11.12 item 2 says Windows will likely show nothing.
5. **Claude Code's pictures do not show** (known after the fallback; a kitty APC is ignored with no print and no reply: item "APC").
6. For F1 and F2: every `Terminal` of the app gets `windowOptions: {}` (a shared default is poisoned for the life of the page once any addon loads), and disposing the addon resets that terminal's three flags; the veto must read the real image size from the payload (IIP: PNG `IHDR`, GIF header, JPEG segment walk) because the addon accepts a JPEG whose size it cannot read for the browser (the page-error row above); the anchor is the row read inside the handler.

`imageSize` proved in the page (the segment walk the architect asked for): PNG `IHDR`, GIF header, and for a JPEG: skip every `APPn`, take the first `SOF0` to `SOF15` except `C4`, `C8`, `CC`, refuse when none comes before `SOS` or `EOI`. On the fixtures: the 20000x20000 PNG (valid and header only) -> 20000x20000; the 7000x7000 JPEG -> 7000x7000 (`C0`), with `SOF1` -> 7000x7000 (`C1`); **the EXIF-thumbnail JPEG -> 60000x60000** (it skips the 16x16 thumbnail inside `APP1`), with `SOF1` -> 60000x60000; the 100x50 PNG -> 100x50; a JPEG with no `SOF` and 40 zero bytes -> refused. A veto using it (first 4096 base64 chars, decoded; refuse over 6,000,000 px or when unknown) on the EXIF-thumbnail JPEG, the 7000x7000 JPEG and the 20000x20000 PNG: `true`, nothing drawn, `storageUsage` 0. (A real `APP1` can be up to 64 KB, so the real veto must read as many bytes as the walk needs, not a fixed 4096 characters.)

## How it was run

Scratch install (outside the repo): `npm install --ignore-scripts --save-exact @xterm/addon-image@0.9.0` in an empty folder with its own `package.json`. The runner maps `/nm/xterm/` to the repo's `node_modules/@xterm/xterm/` (6.0.0), `/nm/webgl/` to the repo's `node_modules/@xterm/addon-webgl/` and `/nm/addon-image/` to the scratch folder, serves the page through `page.route` on `http://spike.test/` and aborts any other host. One run at a time: `node s0prime-run.mjs tests` (items 1 to 13 and the surface), `bombs [kinds] [renderers]` (item 9; the kinds are in `BOMBS` and `sixelw_<width>_<bands>`), `ztests [names] [renderers]` (the `z_` tests run on a fresh default `windowOptions`), `idle` (item 8), `fixtures` (builds the PNG and JPEG fixtures once in a throwaway page, so building them is not counted as growth). Runner source (the page and this runner are not committed):

```js
// IKE-343 S0' runner. Usage: node s0prime-run.mjs <tests|bombs|idle|fixtures> [test,test] [webgl,dom]
import { createRequire } from "node:module";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, extname } from "node:path";
const REPO = "/Users/ikeha/Documents/AI/ikeTerm";
const SCR = "/private/tmp/claude-501/s/142204188892/scratchpad";
const require = createRequire(REPO + "/package.json");
const { chromium } = require("playwright");
const HTML = REPO + "/docs/ui-sandbox/2026-12-18-terminal-images-spike.html";
const MAP = {
  "/nm/xterm/": REPO + "/node_modules/@xterm/xterm/", // the shipped 6.0.0 (task: the repo's own copy)
  "/nm/addon-image/": SCR + "/s0prime/node_modules/@xterm/addon-image/",
  "/nm/webgl/": REPO + "/node_modules/@xterm/addon-webgl/",
};
const MIME = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const mode = process.argv[2] || "tests";
const only = process.argv[3] ? process.argv[3].split(",") : null;
const renderers = process.argv[4] ? process.argv[4].split(",") : ["webgl", "dom"];
const MARK = "s0prime" + process.pid;
const launchBase = ["--enable-precise-memory-info", "--js-flags=--expose-gc", "--s0prime-marker=" + MARK];

function procs() {
  return execSync("ps -axo pid=,ppid=,rss=,command=").toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], rss: +m[3], cmd: m[4] }));
}
function rss() { // MB of this run's browser: renderers and gpu, by descendant walk from the process that carries MARK
  const ps = procs(); const main = ps.find((p) => p.cmd.includes("--s0prime-marker=" + MARK) && !p.cmd.includes("--type="));
  if (!main) return { renderer: -1, gpu: -1, all: -1 };
  const kids = new Map(); for (const p of ps) { (kids.get(p.ppid) || kids.set(p.ppid, []).get(p.ppid)).push(p); }
  const seen = []; const walk = (pid) => { for (const k of kids.get(pid) || []) { seen.push(k); walk(k.pid); } }; walk(main.pid);
  const sum = (f) => Math.round(seen.filter(f).reduce((a, p) => a + p.rss, 0) / 1024);
  return { renderer: sum((p) => p.cmd.includes("--type=renderer")), gpu: sum((p) => p.cmd.includes("--type=gpu-process")), all: sum(() => true) + Math.round(main.rss / 1024) };
}
let FIX = {};
async function newPage(browser, peak) {
  const ctx = await browser.newContext({ acceptDownloads: false });
  const page = await ctx.newPage();
  const logs = { console: [], pageerror: [], requests: [], downloads: [], crash: false, blocked: [] };
  page.on("console", (m) => logs.console.push(m.type() + ": " + m.text().slice(0, 300)));
  page.on("pageerror", (e) => logs.pageerror.push(String(e.message).slice(0, 300)));
  page.on("download", (d) => logs.downloads.push(d.suggestedFilename()));
  page.on("crash", () => (logs.crash = true));
  page.on("request", (r) => logs.requests.push(r.method() + " " + r.url().slice(0, 120)));
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== "spike.test") { logs.blocked.push(u.href.slice(0, 120)); return route.abort(); }
    if (u.pathname === "/" || u.pathname === "/index.html") return route.fulfill({ body: readFileSync(HTML), contentType: "text/html" });
    for (const [pre, dir] of Object.entries(MAP)) if (u.pathname.startsWith(pre)) { const f = join(dir, u.pathname.slice(pre.length)); if (existsSync(f)) return route.fulfill({ body: readFileSync(f), contentType: MIME[extname(f)] || "application/octet-stream" }); }
    logs.blocked.push("404 " + u.pathname); return route.fulfill({ status: 404, body: "" });
  });
  await page.exposeFunction("__rss", () => rss().renderer);
  await page.exposeFunction("__fix", (n) => FIX[n]);
  await page.exposeFunction("__mark", (w) => { const r = rss().renderer; if (w === "start") { peak.armed = true; peak.base = r; peak.max = r; } else { peak.armed = false; peak.end = r; } return r; });
  await page.goto("http://spike.test/");
  const driver = await page.evaluate(() => document.getElementById("driver").textContent);
  await page.evaluate(driver);
  return { ctx, page, logs };
}
const results = {};
const tag = mode + (only ? "-" + only.join("+").slice(0, 40) : "") + "-" + renderers.join("+");
const save = () => writeFileSync(SCR + "/s0prime-results-" + tag + ".json", JSON.stringify(results, null, 1));

if (mode === "fixtures") {
  const browser = await chromium.launch({ args: launchBase });
  const peak = {}; const { page, ctx } = await newPage(browser, peak);
  FIX = await page.evaluate(() => spike.makeFixtures());
  writeFileSync(SCR + "/s0prime-fixtures.json", JSON.stringify(FIX));
  console.log(JSON.stringify(FIX.info), Object.keys(FIX).map((k) => k + ":" + (FIX[k].length || 0)).join(" "));
  await ctx.close(); await browser.close(); process.exit(0);
}
if (existsSync(SCR + "/s0prime-fixtures.json")) FIX = JSON.parse(readFileSync(SCR + "/s0prime-fixtures.json", "utf8"));

if (mode === "idle") {
  const out = [];
  for (let round = 0; round < 3; round++) for (const addon of [false, true]) {
    const browser = await chromium.launch({ args: launchBase });
    const peak = {}; const { ctx, page, logs } = await newPage(browser, peak);
    const r = await page.evaluate(([a]) => spike.idle(16, a), [addon]);
    out.push({ ...r, rssMB: rss().renderer, errs: logs.pageerror.length, blocked: logs.blocked.length }); await ctx.close(); await browser.close();
  }
  writeFileSync(SCR + "/s0prime-results-idle.json", JSON.stringify(out, null, 1)); console.log(JSON.stringify(out));
  process.exit(0);
}

const ZTESTS = process.argv[3] && mode === "ztests" ? process.argv[3].split(",") : ["z_core_replies", "z_veto_strict", "z_space_topleft", "z_unterminated_8MiB"];
const TESTS = mode === "ztests" ? ZTESTS : ["s1_package", "s2_iip", "s3_sixel", "s4_inline", "s5_keys", "s6_veto", "s7_storage", "s10_replies", "s11_surface", "s12_unterminated_iip", "s13_kitty_apc", "s14_shared_windowoptions", "s15_over10M", "s16_cover_scroll"];
const BOMBS = process.argv[3] && mode === "bombs" && process.argv[3].startsWith("sixelw") ? process.argv[3].split(",") : ["ctl_iip", "jpeg60000_exif", "jpeg60000_sof1", "jpeg7000_sof1_fake", "sixel1x59", "sixel5x59", "sixel5x59_veto", "sixel10x59", "png20000", "png20000_hdr", "jpeg7000", "jpeg7000_sof1", "iip_size_over", "iip_8MiB_junk", "ctl_sixel", "sixel_raster20000", "sixel_noraster_20000x400", "sixel_9MB"];
for (const renderer of renderers) {
  const args = renderer === "webgl" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", ...launchBase] : launchBase;
  const browser = await chromium.launch({ args });
  console.error("browser", browser.version(), renderer);
  const jobs = mode === "bombs" ? BOMBS.filter((k) => !only || only.includes(k) || k.startsWith("sixelw")).flatMap((k) => [1, 2, 3].slice(0, process.argv[3] && process.argv[3].startsWith("sixelw") ? 2 : 3).map((n) => ({ name: "s9_bomb", opts: k.endsWith("_veto") ? { kind: k.slice(0, -5), veto: true } : { kind: k }, key: "s9_bomb/" + k + "/" + n }))) : TESTS.filter((k) => !only || only.includes(k)).map((k) => ({ name: k, opts: {}, key: k }));
  for (const job of jobs) {
    const peak = { armed: false, base: 0, max: 0, end: 0 };
    const { ctx, page, logs } = await newPage(browser, peak);
    const iv = setInterval(() => { if (peak.armed) { try { peak.max = Math.max(peak.max, rss().renderer); } catch {} } }, 40);
    let res;
    try { res = await Promise.race([page.evaluate(([n, rd, o]) => spike.run(n, rd, o), [job.name, renderer, job.opts]), new Promise((_, j) => setTimeout(() => j(new Error("timeout 150s")), 150000))]); } catch (e) { res = { runnerError: String(e.message).slice(0, 300) }; }
    clearInterval(iv);
    let extra = {};
    if (job.name === "s9_bomb") extra.rssPeakMB = { base: peak.base, peak: peak.max, end: peak.end, growthPeak: peak.max - peak.base, gpu: rss().gpu };
    results[renderer + "/" + job.key] = { res, extra, logs: { ...logs, requests: logs.requests.filter((x) => !/spike\.test\/(nm)\//.test(x) && !/spike\.test\/$/.test(x)), nRequests: logs.requests.length, console: logs.console.slice(0, 12) } };
    await ctx.close(); save();
  }
  await browser.close();
}
save(); console.log("saved", SCR + "/s0prime-results-" + tag + ".json", Object.keys(results).length);
```

Cleanup: the scratch install folder, the runner, the test fragments, the result files, the log and the fixtures file were deleted (by exact name; other agents' files in the scratchpad were not touched); `test-results/` holds only a `.last-run.json` dated 16 Dec, not from this step (the runner uses the Playwright library, not the test runner), left as is; the repo's `node_modules`, `package.json` and `package-lock.json` are unchanged.


---

# S0'' (final options) (2026-12-18)

**Verdict: PASS.** Both must-hold items pass under WebGL and DOM (item 1: SIXEL off allocates nothing; item 2: no size report in any terminal). Four recorded items change the design: DA1 does not claim SIXEL (so no DA1 handler), a `px` or `%` width wider than the pane is drawn past it (not fitted), WebP does not draw (the veto passes PNG, JPEG and GIF), and a broken body raises two page events (an `error` and an `unhandledrejection`). **Recommendation: the PM may be asked for `0.9.0` exact (step G).** One thing to put in AC28: the addon still answers `CSI ? 1;1 S` and `CSI ? 2;1 S` with `sixelSupport: false` (item 2).

## What was run

- Addon `@xterm/addon-image@0.9.0` re-installed with `npm install --ignore-scripts --save-exact` in a NEW scratch folder outside the repo (the S0' one was deleted). Registry metadata read again before the install: MIT, no dependency, no install script, no peer, `dist.unpackedSize` 718554, `dist.integrity` `sha512-oYWA8/QAr5/Emwl1xL7WCoOqeG3IZfpzEz/OVq1j4Oi9934TQmHiyubClikRf0D/jL3JNiNuz/Lsqx0kXQ02BA==`: all equal to S0'. The core and webgl are the repo's own 6.0.0 and 0.19.0, read by path. Repo `package.json` 42fc8d81e95f5d5bcab280f27f31582e883b14597013d0879689ede159fe535d and `package-lock.json` 905d7180b7ff54b6d713dc73eb8c8bdfb99afbe02da26d940ad06d4c591edb8c: identical before and after; `npm ls` in the repo shows only xterm 6.0.0.
- Final options in the page (`DESIGN_FINAL`): `sixelSupport: false`, `enableSizeReports: false`, `pixelLimit: 6000000`, `iipSizeLimit: 8388608`, `storageLimit: 134.217728`, `showPlaceholder: true`; each `Terminal` with its own `windowOptions: {}` (except where a row says "default"). Confirmed on the built addon: `_opts` holds those values, the addon's handlers are `["iip"]` only, no DCS `q` handler is registered (0), one OSC 1337 handler, `windowOptions` stays `{}`.
- Same browser, harness and CSP as S0' (Chromium 156, swiftshader WebGL and DOM, page through `page.route`). 51 runs in a fresh page each, one at a time (the first `u4_px` WebGL run timed out because the page's own scan copied a 2000x2000 canvas per cell; the test was changed to read one canvas at the anchor, then both renderers re-run). In every run: 0 other requests, 0 blocked, 0 downloads, 0 CSP events, 0 crashes. Page errors: only the item 6 ones.
- Not run: the real Tauri WebView, Windows, a real viewer program, the `sixelSupport: false` with `iipSupport` off.

## Item 1: SIXEL off (must hold) (3 runs each; growth = renderer RSS peak between the write's start and its callback, in MB, "run/at-callback")

| Write | Drawn | `storageUsage` | Typed | With addon (final options) | No addon at all | Difference | Result |
| ----- | ----- | -------------- | ----- | -------------------------- | --------------- | ---------- | ------ |
| the 2x2 SIXEL | 0 px (WebGL and DOM) | 0 | nothing | WebGL 0, 0, 0; DOM 0, 1, 0 | WebGL 0, 0, 0; DOM 0, 0, 0 | at most 1 | **PASS** |
| unsized 20000 px wide, 67 bands (8 Mpx) | 0 | 0 | nothing | WebGL 0, 0, 0; DOM 1, 0, 0 | WebGL 0, 0, 0; DOM 0, 0, 0 | at most 1 | **PASS** |
| ten 5.9 Mpx SIXELs in one write | 0 | 0 | nothing | WebGL 0, 0, 1 (at callback 1, 1, 1); DOM 0, 0, 0 (at callback 4, 0, 0) | WebGL 1, 0, 0; DOM 1, 2, 1 | at most 4 (S0' with SIXEL on: +173 to +281) | **PASS** |

- JS heap peak growth: 0 to 1.0 MB with the addon, 0 to 1.0 MB with no addon, for all three. The limit is 8 MiB. No console warning (`SIXEL: …`), no page error: the core ignores the DCS and nothing decodes it.
- Positive control, in the same terminals after each measurement: an IIP with `size=` draws (1280 px WebGL, 1344 DOM), so the addon was alive while SIXEL was off.

## Item 2: replies (must hold). Terminals with their own `windowOptions: {}`: A with the addon, B with no addon, A again after `addon.dispose()`; plus C and D with the DEFAULT `windowOptions` made after the addon was loaded and after it was disposed. Same bytes under WebGL and DOM (the pixel numbers below are from a 300x150 box)

| Query | A with addon | B no addon | A after dispose | C, D (default `windowOptions`) |
| ----- | ------------ | ---------- | --------------- | ------------------------------ |
| `CSI c`, `CSI 0 c` | `ESC[?1;2c` | `ESC[?1;2c` | `ESC[?1;2c` | `ESC[?1;2c` |
| `CSI > c` | `ESC[>0;276;0c` | same | same | same |
| `CSI 14 t`, `CSI 16 t`, `CSI 18 t` | **none** | **none** | **none** | **none** |
| `CSI ? 1;1 S` | `ESC[?1;0;256S` | none | none | none |
| `CSI ? 2;1 S` | `ESC[?2;0;360;136S` | none | none | none |
| `CSI ? 1;3;256 S` | `ESC[?1;0;256S` | none | none | none |
| `CSI ? 2;3;800;600 S` | `ESC[?2;2S` | none | none | none |
| `CSI > q` | none | none | none | none |
| `CSI 6 n` | `ESC[1;1R` | same | same | same |

- **No size report in any of the three terminals: PASS.** The addon with `enableSizeReports: false` writes nothing into `windowOptions` (it stays `{}`), even into the shared default: terminals C and D, which took xterm's default, stay silent too. No reset on dispose is needed.
- **Every reply matches AC28's form** (`ESC [`, optional `?` or `>`, digits and `;`, one final letter): 0 outside; none names a product: **PASS.**
- **DA1 does not claim SIXEL** (record only): with `sixelSupport: false` the addon's DA1 handler declines and the core answers its own `ESC[?1;2c` (no `4`), identical with and without the addon. **So no DA1 handler is needed (11.1 decision 9's `da1Reply` is not built).**
- **The XTSMGRAPHICS handler is registered whatever `sixelSupport` says** (it is not conditional in the source): with the addon, `CSI ? 1;1 S` and `CSI ? 2;1 S` are answered (palette size and the pane's pixel size `ESC[?2;0;<w>;<h>S`), and the two set forms are answered with a status. They match AC28's form but the geometry one is a pixel size report that `enableSizeReports: false` does not switch off. Not a must-hold failure (item 2's list is `CSI 14/16/18 t`). If the PM wants "no size report" to cover it, the page needs an `onData` filter or a veto for `CSI ? 2;1 S`; they vanish after `dispose()` (the handlers go with it).

## Item 3: `size=` with the final options (record only; PNG 100x50, 337 bytes; `width=10;height=4`), WebGL / DOM

| Sequence | No veto | With the 11.17 size rule as the veto |
| -------- | ------- | ------------------------------------ |
| `size=337` (exact) | drawn: 5120 px / 5376 | passes, drawn: same |
| no `size=` | **nothing** | refused (`true`), nothing |
| `size=336` (one less) | **nothing** | refused, nothing |
| `size=338` (one more) | **nothing** | refused, nothing |
| `size=0` | nothing | refused, nothing |

- As in S0': only the exact byte count draws, so a veto that refuses every other case loses nothing the addon would have drawn. The rule needs no decode: it compares `size=` with `floor(len x 3/4)` minus the padding of the body's base64.
- **`preserveAspectRatio=0` is needed for the fit:** with it the 100x50 picture fills 10x4 cells (80x64 px WebGL, 84x64 DOM, `storageUsage` 0.0205 / 0.0215, 40 cells); without it the aspect is kept (80x40, 10x3 cells, 30 cells). Nothing typed back, no page error, in every case.

## Item 4: a `px` or `%` width wider than the pane (record only; the grid is 640 px WebGL / 672 px DOM, 80 columns), `size=` exact, `preserveAspectRatio=0` unless stated

| `width`, `height` | Canvas drawn (W x H) | Result |
| ----------------- | -------------------- | ------ |
| `2000px`, `100px` | 2000x100 | **drawn past the grid** (clipped by the layer at the pane's width); `storageUsage` 0.8 |
| `2000px` (aspect kept) | 2000x1000 | past the grid and 40 rows tall (buffer scrolled); 8.0 |
| `2000px`, `2000px` | 2000x2000 | past the grid, 4 Mpx (under `pixelLimit`); 16.0 |
| the grid width in px (640 / 672), `50px` | 640x50 / 672x50 | fits exactly |
| `100%`, `50px` | 640x50 / 672x50 | fits exactly |
| `300%`, `50px` | 1920x50 / 2016x50 | past the grid |
| `auto`, `auto` (100x50 source) | 100x50 | its own size |

**A `px` or `%` width larger than the pane is not fitted by 0.9.0** (unlike `width=auto`, which S0' found fitted to the grid width). Decision 11's refusal must cover `px` and `%`: parse the `width` value and refuse when `px` exceeds the pane width or `%` exceeds 100 (the 4 Mpx case shows `pixelLimit` alone does not stop a picture far wider than the pane).

## Item 5: other types through IIP (record only; each with its exact `size=`, no veto; `width=10;height=4;preserveAspectRatio=0`)

| Type | Result |
| ---- | ------ |
| PNG (138 B, 40x20) | drawn (5120 px WebGL / 5376 DOM) |
| **GIF, 2 frames** (85 B, 2x1 px, hand-built: two graphic-control blocks and two image descriptors; `ImageDecoder` does not exist in this headless build, so the frame count is by the bytes, and the browser decodes it because the addon drew it) | **drawn**, as a still picture (one picture, 5120 px / 5376; the addon does no animation) |
| **WebP** (518 B, made by the browser) | **nothing drawn**, no error, nothing typed (the addon's type sniffing knows PNG, JPEG and GIF only; `unsupported` is dropped) |
| JPEG (773 B) | drawn |

The veto passes only the types that draw (PNG, JPEG, GIF): **GIF draws, so AC26 stays.** A WebP is silently ignored by the addon, so the veto's type check can refuse it with a line or let it fall through.

## Item 6: an undecodable body (record only; `size=` exact, `width=10;height=4`, the size rule passed each one)

| Body | Drawn | Events raised |
| ---- | ----- | ------------- |
| PNG, valid IHDR 60x40, body truncated in the middle (4229 B) | nothing, `storageUsage` 0 | 2 |
| PNG cut right after IHDR (41 B) | nothing | 2 |
| valid IHDR + 4 junk bytes of IDAT (61 B) | nothing | 2 |
| a whole valid PNG with one flipped byte (bad CRC, 8425 B) | nothing | 2 |

- **The rejection is an uncaught promise rejection, and also an `error` event.** Per failing picture, two window events: `error` with the message `Uncaught InvalidStateError: The source image could not be decoded.`, then `unhandledrejection` with `reason.name` `InvalidStateError` and `reason.message` `The source image could not be decoded.` (Playwright counts them as 2 page errors; 16 in all for 4 cases x 2 renderers x 2 events). The addon's `createImageBitmap` call has no `catch`. **The handler of decision 7 must swallow `unhandledrejection` whose `reason.name` is `InvalidStateError` and whose message is that text, and `preventDefault()` it; the matching `error` event is raised for the same failure** (not tested whether `preventDefault()` on the rejection stops the `error` event; the test for it is a Q1 check).
- The addon recovers: a good picture drawn after the four failures drew (1280 px WebGL / 1344 DOM). The cursor did not move and nothing was typed or printed for a failed picture.

## Item 6b: the cheap liveness probe (record only)

`extractTileAtBufferCell(x, y)` returns a canvas 8x16 (a tile) or `undefined`, and **it returns `undefined` exactly when `getImageAtBufferCell` does**: compared on every cell of a 12x6 box (and the anchor) in 6 cases, 0 mismatches in both renderers:

| Case | Cells with a picture (get / tile) | At the anchor |
| ---- | --------------------------------- | ------------- |
| picture drawn | 40 / 40 | both return it |
| a space over the top-left cell | 39 / 39 | both `undefined` |
| `EL 0` from the top-left cell | 30 / 30 | both `undefined` |
| `ED 2` | 0 / 0 | both `undefined` |
| a picture on the last row | 40 / 40 | both return it |
| scrolled out of the 1000-line scrollback | none | both `undefined`, `storageUsage` 0 |

Cost per call on this 80x64 picture: tile 0.015 ms, full read 0.013 ms (WebGL); 0.014 / 0.017 (DOM): no difference on a small picture, so the gain is for large ones (S0': 0.1 to 0.5 ms for a 500x500 copy of 1 MB). **PASS for the use in 11.17** (it answers "does a picture still exist at the anchor" exactly as the full read does).

## Pass condition (11.2 S0'')

| Must hold, under WebGL and DOM | Result |
| ------------------------------ | ------ |
| Item 1: draws nothing, adds 0 to `storageUsage`, peak renderer growth at most 8 MiB above the same write with no addon | **PASS** (at most 4 MB above; 0 drawn; usage 0) |
| Item 2: no `CSI 14/16/18 t` answer in the three terminals; every reply matches AC28's form | **PASS** |

**Verdict: PASS.** For the architect and the PM:

1. DA1 carries no `4` (the core's `ESC[?1;2c`): no DA1 handler is needed.
2. The XTSMGRAPHICS answers stay with the addon even with SIXEL off (item 2): decide whether `CSI ? 2;1 S`'s pixel size is acceptable under "no size report", or filter it.
3. The veto refuses a `px` or `%` width larger than the pane (item 4); `width=auto` and cell widths over the grid were settled in S0'.
4. WebP is not drawn; GIF is (as a still picture), so AC26 stays.
5. F2's `unhandledrejection` handler targets `InvalidStateError` with that message; the `error` event of the same failure is also raised.

Note added 2026-12-19 (spec 11.21): the cheap probe of item 6b has a side effect. `extractTileAtBufferCell` calls the addon's `_rescaleImage`, which keeps a second rescaled canvas when the cell size differs, and `storageUsage` counts both (`ImageStorage.ts:180`). The e2e run saw the total rise 1.7 MB past the 64 MiB limit in 3 of 6 runs. F2 now probes with `getImageAtBufferCell` only when the listed bytes exceed `storageUsage`.
6. The PM's word on `0.9.0` exact can be asked.

## How it was run (S0'')

Runner: the S0' runner of the section above with the scratch path changed to the new folder, the job lists replaced (`sixel`: the three SIXEL writes with and without the addon, 3 runs each; `ztests`: item 2; `tests`: items 3 to 6b), and the tests `t_sixel_off`, `z_u2_replies`, `u3_size`, `u4_px`, `u5_types`, `u6_undecodable`, `u6b_tile`, `u7_final_sanity` added to the page (`DESIGN_FINAL`, `make({ final: true })`, `installSizeVeto`). The page keeps the S0' tests. Cleanup: the new scratch install folder, the runner, the result files, the log and the helper scripts were deleted by exact name; the repo's `node_modules`, `package.json` and `package-lock.json` are unchanged.
