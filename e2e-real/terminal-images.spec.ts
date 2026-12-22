import * as fx from "../e2e/fixtures/terminal-images.ts";
import { closeApp, openApp, reset, stopHost, until } from "./session.ts";
import { click, exists, named, setValue, useVietnamese } from "./v2.ts";

/**
 * IKE-357 on the real app and its real renderer (WKWebView and WebGL on macOS, WebView2 on Windows, WebKitGTK on Linux). The picture layer of a tab that stayed
 * open while the setting "Hiện ảnh trong terminal" went off and on again must draw the next picture. The page is fed the way the host feeds it: through
 * the `pty-data:<id>` event of the tab, so no shell command is needed and the test is the same on the three systems.
 */
describe("ikeTerm pictures on a real host", function () {
  this.timeout(240000);
  let browser: any;

  beforeEach(async () => {
    browser = null;
    await reset();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await useVietnamese(browser);
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
    await stopHost();
  });

  const paneId = (): Promise<string> =>
    until("the visible terminal pane", 20000, () =>
      browser.execute(() => [...document.querySelectorAll("[data-pane]")].find((p) => (p as HTMLElement).offsetWidth > 0)?.getAttribute("data-pane") ?? null),
    );
  /** Gives the tab bytes as the host does: the page's own listener of `pty-data:<id>` hears them. */
  const feed = (id: string, text: string) =>
    browser.executeAsync(
      (event: string, payload: string, done: (r: { err?: string }) => void) => {
        (window as any).__TAURI_INTERNALS__.invoke("plugin:event|emit", { event, payload }).then(
          () => done({}),
          (e: unknown) => done({ err: String(e) }),
        );
      },
      `pty-data:${id}`,
      text,
    );
  /** The non-transparent pixels of the picture layer of the tab, 0 when the layer is not there. */
  const painted = (id: string): Promise<number> =>
    browser.execute((pane: string) => {
      const c = document.querySelector(`[data-pane="${pane}"] canvas.xterm-image-layer`) as HTMLCanvasElement | null;
      if (!c || !c.width || !c.height) return 0;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    }, id);
  /** The Settings switch, changed the way the owner does it, and back to the terminal. */
  async function setImages(on: boolean) {
    await click(browser, named("button", "Cài đặt"));
    const box = '//input[@type="search"]';
    await (await browser.$(box)).waitForExist({ timeout: 20000 });
    await setValue(browser, box, "Hiện ảnh trong terminal");
    const sw = '//*[@id="set-images"]';
    await (await browser.$(sw)).waitForExist({ timeout: 20000 });
    const checked = async () =>
      (await browser.execute(
        (x: string) => (document.evaluate(x, document, null, 9, null).singleNodeValue as HTMLElement).getAttribute("aria-checked"),
        sw,
      )) === "true";
    if ((await checked()) !== on) {
      await click(browser, sw);
      await click(browser, '//button[normalize-space(.)="Lưu"]');
      await until("the switch to be saved", 20000, async () => (await checked()) === on);
    }
    await click(browser, '//button[normalize-space(.)="Quay lại"]');
    await until(
      "the terminal to be back",
      20000,
      async () => (await exists(browser, "//*[@data-pane]")) && !(await exists(browser, '//input[@type="search"]')),
    );
  }
  const pictureHome = "\u001b[2J\u001b[H";
  const picture = () => fx.iipCells(fx.png(40, 40), 10, 4);

  it("a picture is drawn in the same open tab after the setting is switched off and on again (IKE-357)", async () => {
    const id = await paneId();
    const gl = await browser.execute(
      (pane: string) =>
        [...document.querySelectorAll(`[data-pane="${pane}"] .xterm-screen canvas:not(.xterm-image-layer)`)].map((c) => {
          const x = (c as HTMLCanvasElement).getContext("webgl2") ?? (c as HTMLCanvasElement).getContext("webgl");
          return x ? `gl:${!(x as WebGLRenderingContext).isContextLost()}` : "2d";
        }),
      id,
    );
    console.log(`      renderer canvases: ${gl.join(",")}`);
    await feed(id, pictureHome + picture());
    await until("the first picture to be painted", 20000, async () => (await painted(id)) > 0);
    await setImages(false);
    await until("the layer to be empty with the setting off", 20000, async () => (await painted(id)) === 0);
    // a picture printed while it is off is refused with the line of the veto
    await feed(id, "\r\n" + picture());
    await setImages(true);
    await feed(id, pictureHome + picture());
    await until("a picture to be painted in the same tab after off and on", 20000, async () => (await painted(id)) > 0);
  });
});
