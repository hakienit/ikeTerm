import { remote } from "webdriverio";
import { expect } from "chai";
import { existsSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

describe("ikeTerm app", () => {
  let browser: any;
  const appBinaryPath = process.env.APP_BINARY_PATH;

  if (!appBinaryPath || !existsSync(appBinaryPath)) {
    throw new Error(`APP_BINARY_PATH not set or binary not found at ${appBinaryPath}`);
  }

  before(async function () {
    this.timeout(120000);
    browser = await remote({
      automationProtocol: "webdriver",
      hostname: "127.0.0.1",
      port: 4444,
      path: "/",
      logLevel: "info",
      // Linux: tauri-driver in front of WebKitWebDriver. Windows: msedgedriver itself (its verbose log is kept by
      // the workflow), with the capabilities tauri-driver would send. WebdriverIO 9 asks for BiDi by default; both reject it.
      capabilities: (process.platform === "win32"
        ? { browserName: "webview2", "ms:edgeOptions": { binary: appBinaryPath, webviewOptions: {} }, "wdio:enforceWebDriverClassic": true }
        : { "tauri:options": { application: appBinaryPath }, "wdio:enforceWebDriverClassic": true }) as any,
    });

    // Wait for app to stabilize
    await browser.pause(2000);
  });

  after(async function () {
    if (browser) {
      try {
        await browser.deleteSession();
      } catch (e) {
        // ignore
      }
    }
  });

  it("window opens with sidebar and the quick-jump button", async function () {
    this.timeout(30000);
    const sidebar = await browser.$("aside");
    await sidebar.waitForDisplayed({ timeout: 20000 });
    // The quick jump is a button, in Vietnamese or English.
    const jump = await browser.$('//button[contains(., "Nhảy tới tab") or contains(., "Jump to")]');
    expect(await jump.isExisting()).to.be.true;
  });

  it("Shell tab exists at start", async function () {
    this.timeout(30000);
    await (await browser.$(".xterm")).waitForExist({ timeout: 20000 });
  });

  it("can run a command in the Shell tab", async function () {
    this.timeout(60000);
    // The terminal draws on a canvas (no text in the DOM), so the command writes a file the test reads.
    const out = join(tmpdir(), `iketerm-e2e-${Date.now()}.txt`);
    let text = "";
    for (let i = 0; i < 150 && !text.includes("iketerm-ok"); i++) {
      // the shell may not read input yet when the tab opens: type the command again every 9 s, into xterm's own
      // input (a click on the canvas does not always give it the focus)
      if (i % 30 === 0) {
        await browser.execute(() => (document.querySelector(".xterm-helper-textarea") as HTMLTextAreaElement | null)?.focus());
        await browser.keys(`echo iketerm-ok > "${out}"`.split(""));
        await browser.keys(["Enter"]);
      }
      await browser.pause(300);
      // PowerShell writes UTF-16; dropping NULs reads both encodings.
      if (existsSync(out)) text = readFileSync(out, "latin1").replace(/\0/g, "");
    }
    expect(text).to.include("iketerm-ok");
  });

  it("Settings opens with its Framework part", async function () {
    this.timeout(30000);
    // More than one button may carry the name (one hidden at this window size): click the one on screen.
    const buttons = await browser.$$('//button[@aria-label="Cài đặt" or @aria-label="Settings"]');
    let clicked = false;
    for (const b of buttons) {
      if (!clicked && (await b.isDisplayed())) {
        await b.click();
        clicked = true;
      }
    }
    // none on screen (a small runner screen folds the top bar): the shortcut opens it too
    if (!clicked) await browser.keys(process.platform === "darwin" ? ["Meta", ","] : ["Control", "Shift", ","]);
    const page = await browser.$('//section[@aria-label="Cài đặt" or @aria-label="Settings"]');
    await page.waitForDisplayed({ timeout: 10000 });
    expect(await (await page.$('.//nav//button[contains(., "Framework")]')).isExisting()).to.be.true;
  });
});
