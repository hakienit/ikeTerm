import { expect } from "chai";
import { execFileSync } from "child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, join } from "path";
import { assertDataIsSafe, closeApp, dataDir, events, invoke, openApp, printed, shown, stopHost, typeLine, until } from "./session.ts";
import { exists, reloadPage, removeTempFolders, tempRepo, textOf, useVietnamese } from "./v2.ts";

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

  const section = '//section[@aria-label="Cài đặt" or @aria-label="Settings"]';
  const openSettings = async () => {
    if (await shown(browser, section)) return;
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
    await until(`Settings to show (buttons: ${buttons.length}, clicked: ${clicked})`, 10000, () => shown(browser, section));
  };

  it("Settings opens with its Framework part", async function () {
    this.timeout(30000);
    await openSettings();
    const page = await browser.$(section);
    expect(await (await page.$('.//nav//button[contains(., "Framework")]')).isExisting()).to.be.true;
  });

  it("a language picked in Settings reaches the host, and picking the first one again does too", async function () {
    this.timeout(90000);
    await openSettings();
    // a script click: a click by position may land while the dialog or the page still moves
    const click = async (xpath: string) => {
      const el = await browser.$(xpath);
      await el.waitForExist({ timeout: 10000 });
      await browser.execute((b: HTMLElement) => b.click(), el);
    };
    // the two names are the same in both languages
    const pick = async (lang: string) => {
      await click(`${section}//nav//button[contains(., "Giao diện") or contains(., "Appearance")]`);
      await click(`${section}//button[@role="radio" and contains(., "${lang === "en" ? "English" : "Tiếng Việt"}")]`);
    };
    const hostHolds = (lang: string) => until(`host.lang to hold ${lang}`, 10000, () => readFileSync(join(dataDir, "host.lang"), "utf8").trim() === lang);

    const first: string = await browser.execute(() => document.documentElement.lang);
    await hostHolds(first); // said by the page as it started
    const other = first === "vi" ? "en" : "vi";
    try {
      await pick(other);
      await hostHolds(other);
    } finally {
      await pick(first);
    }
    await hostHolds(first);
  });

  // Shows the two rows only: nothing here says what the setting would run, and it is set to a command that does nothing.
  it("a repo with a filter of its own says on its sidebar row that its changes are not read, and the repo beside it shows its numbers", async function () {
    this.timeout(120000);
    const [filtered, plain] = [tempRepo("filtered"), tempRepo("plain")];
    execFileSync("git", ["config", "filter.ikt.clean", "cat"], { cwd: filtered, stdio: "ignore" });
    for (const dir of [filtered, plain]) writeFileSync(join(dir, "new.txt"), "one file that is not committed\n");
    await useVietnamese(browser);
    try {
      for (const path of [filtered, plain]) await invoke(browser, "add_recent_repo", { path });
      await reloadPage(browser);
      // the worktree's own line, found by the folder's name in the row's title
      const line = (dir: string) => `//aside//div[button[contains(@title, "${basename(dir)}") and contains(@title, "Chuột phải")]]`;
      const sentence = `${line(filtered)}/following-sibling::*[@data-testid="worktree-refused"]`;
      await until("the sentence under the row", 60000, () => exists(browser, sentence));
      expect(await textOf(browser, sentence)).to.include("không tự đọc thay đổi ở đây");
      await until("the numbers of the repo beside it", 60000, async () => (await textOf(browser, line(plain))).includes("±1"));
      expect(await textOf(browser, line(filtered))).to.not.include("±");
      expect(await exists(browser, `${line(plain)}/following-sibling::*[@data-testid="worktree-refused"]`)).to.equal(false);
    } finally {
      // a browser that is gone must not hide what failed above
      for (const path of [filtered, plain]) await invoke(browser, "remove_recent_repo", { path }).catch(() => {});
      await reloadPage(browser).catch(() => {});
      removeTempFolders();
    }
  });
});
