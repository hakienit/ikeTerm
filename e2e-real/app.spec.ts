import { expect } from "chai";
import { existsSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assertDataIsSafe, closeApp, events, invoke, openApp, printed, shown, stopHost, typeLine, until } from "./session.ts";

describe("ikeTerm app", () => {
  let browser: any;

  before(async function () {
    this.timeout(120000);
    assertDataIsSafe();
    browser = await openApp();
  });

  after(async function () {
    if (browser) await closeApp(browser);
    await stopHost();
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
    // The name has no letter twice in a row: the Linux driver drops the second of two equal keys typed together ("1722" came out "172").
    const out = join(tmpdir(), "iketerm-e2e-ok.txt");
    rmSync(out, { force: true });
    let text = "";
    for (let i = 0; i < 150 && !text.includes("iketerm-ok"); i++) {
      // the shell may not read input yet when the tab opens: type the command again every 9 s, into xterm's own
      // input (a click on the canvas does not always give it the focus)
      if (i % 30 === 0) await typeLine(browser, `echo iketerm-ok > "${out}"`);
      await browser.pause(300);
      // PowerShell writes UTF-16; dropping NULs reads both encodings.
      if (existsSync(out)) text = readFileSync(out, "latin1").replace(/\0/g, "");
    }
    // what the host says, to tell a terminal that never started from one that did not get the keys
    const why = text
      ? ""
      : JSON.stringify({
          status: await invoke(browser, "host_status").catch((e: Error) => String(e)),
          log: events().map((e) => e.type),
          printed: await printed(browser).catch((e: Error) => String(e)),
        });
    expect(text, why).to.include("iketerm-ok");
  });

  it("Settings opens with its Framework part", async function () {
    this.timeout(30000);
    // More than one button may carry the name (one hidden at this window size): click the one on screen.
    const buttons = await browser.$$('//button[@aria-label="Cài đặt" or @aria-label="Settings"]');
    let clicked = false;
    for (const b of buttons) {
      if (!clicked && (await browser.execute((el: HTMLElement) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length), b))) {
        await b.click();
        clicked = true;
      }
    }
    // none on screen (a small runner screen folds the top bar): the shortcut opens it too
    if (!clicked && process.platform === "darwin") {
      // On macOS the shortcut belongs to the app menu, which tells the page with a `menu` event. The embedded driver presses each key twice
      // (the page would toggle Settings open and shut), so the same event is sent once.
      await invoke(browser, "plugin:event|emit", { event: "menu", payload: "settings" });
    } else if (!clicked) {
      await browser.keys(["Control", "Shift", ","]);
    }
    const section = '//section[@aria-label="Cài đặt" or @aria-label="Settings"]';
    await until(`Settings to show (buttons: ${buttons.length}, clicked: ${clicked})`, 10000, () => shown(browser, section));
    const page = await browser.$(section);
    expect(await (await page.$('.//nav//button[contains(., "Framework")]')).isExisting()).to.be.true;
  });
});
