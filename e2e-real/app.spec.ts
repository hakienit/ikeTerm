import { remote } from "webdriverio";
import { expect } from "chai";
import { existsSync } from "fs";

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
      capabilities: {
        // WebdriverIO 9 asks for BiDi (webSocketUrl) by default; WebKitWebDriver and tauri-driver reject it.
        "wdio:enforceWebDriverClassic": true,
        "tauri:options": {
          application: appBinaryPath,
        },
      } as any,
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

  it("window opens with sidebar and search placeholder visible", async function () {
    this.timeout(10000);

    // Check sidebar exists and is displayed
    const sidebar = await browser.$("aside");
    expect(await sidebar.isExisting()).to.be.true;
    expect(await sidebar.isDisplayed()).to.be.true;

    // Check search input with Vietnamese placeholder "Nhảy tới tab, phiên…" or English "Jump to tab, session…"
    const searchInputVi = await browser.$('input[placeholder*="Nhảy"]');
    const searchInputEn = await browser.$('input[placeholder*="Jump"]');
    const hasSearch = (await searchInputVi.isExisting()) || (await searchInputEn.isExisting());
    expect(hasSearch).to.be.true;
  });

  it("Shell tab exists at start", async function () {
    this.timeout(10000);
    // Shell tab is opened by default; check for xterm terminal
    const terminal = await browser.$(".xterm-screen");
    expect(await terminal.isExisting()).to.be.true;
  });

  it("can run echo command in Shell tab and see output", async function () {
    this.timeout(15000);

    // Click on terminal to ensure focus
    const terminal = await browser.$(".xterm-screen");
    await terminal.click();
    await browser.pause(500);

    // Type the echo command and press Enter
    await browser.keys(["e", "c", "h", "o", " ", "i", "k", "e", "t", "e", "r", "m", "-", "o", "k"]);
    await browser.keys(["Enter"]);

    // Poll for output in xterm rows - look for "iketerm-ok" text
    const maxRetries = 50;
    let outputFound = false;

    for (let i = 0; i < maxRetries; i++) {
      try {
        const rows = await browser.$$(".xterm-row");
        if (rows.length > 0) {
          let allText = "";
          for (const row of rows) {
            const text = await row.getText();
            if (text) allText += text + " ";
          }
          if (allText.includes("iketerm-ok")) {
            outputFound = true;
            break;
          }
        }
      } catch (e) {
        // ignore errors during polling
      }
      await browser.pause(200);
    }

    expect(outputFound).to.be.true;
  });

  it("Settings button opens and Framework section is visible", async function () {
    this.timeout(10000);

    // Find and click Settings button (can be in Vietnamese or English)
    let settingsBtn = await browser.$('[aria-label="Cài đặt"]');
    if (!(await settingsBtn.isExisting())) {
      settingsBtn = await browser.$('[aria-label="Settings"]');
    }
    expect(await settingsBtn.isExisting()).to.be.true;
    await settingsBtn.click();

    // Wait for settings panel to open
    await browser.pause(1500);

    // Look for Framework section - try multiple selectors
    // 1. By aria-label containing "Framework"
    let found = false;
    try {
      const byAriaLabel = await browser.$('[aria-label*="Framework"]');
      if (await byAriaLabel.isExisting()) {
        found = true;
      }
    } catch (e) {
      // continue
    }

    // 2. By text content containing "Framework"
    if (!found) {
      try {
        const byXPath = await browser.$('xpath=//*[contains(text(), "Framework")]');
        if (await byXPath.isExisting()) {
          found = true;
        }
      } catch (e) {
        // continue
      }
    }

    // 3. Last resort: look for any element with Framework in class or data attribute
    if (!found) {
      try {
        const byClass = await browser.$('[class*="framework"], [data-*="framework"]');
        if (await byClass.isExisting()) {
          found = true;
        }
      } catch (e) {
        // continue
      }
    }

    expect(found).to.be.true;
  });
});
