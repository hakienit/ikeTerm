import { expect } from "chai";
import { mkdirSync, rmSync } from "fs";
import { join } from "path";
import { alive, button, clickAndQuit, closeApp, dataDir, events, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";

/** The ikeTerm host seen from the real app: the terminals outlive the app, quitting asks, a dead host is recovered, a missing one is explained. */
describe("ikeTerm host in the real app", function () {
  this.timeout(180000);
  let browser: any;

  beforeEach(async () => {
    browser = null;
    await reset();
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
    await stopHost();
  });

  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  const quitDialog = async () => {
    await invoke(browser, "quit_request");
    const dialog = await browser.$('//*[@role="dialog"]');
    await dialog.waitForDisplayed({ timeout: 10000 });
    return dialog;
  };
  // a script click: the dialog zooms in, and a click by position may land while its buttons still move
  const click = async (xpath: string) => browser.execute((b: HTMLElement) => b.click(), await browser.$(xpath));

  it("the app closes with the terminal kept, and the next app finds the same session again", async () => {
    await open();
    const before = await running(browser);
    await quitDialog();
    await clickAndQuit(browser, button("Giữ chạy nền", "Keep running"));
    await closeApp(browser);
    expect(alive(before.host), "the host outlives the app").to.equal(true);
    expect(alive(before.pid), "so does the shell").to.equal(true);

    await open();
    const after = await running(browser);
    expect(after).to.deep.equal(before);
    const mine = events().filter((e) => e.session === before.session);
    expect(mine.filter((e) => e.type === "session.spawned")).to.have.length(1);
    expect(mine.some((e) => e.type === "client.attached")).to.equal(true);
  });

  it("quitting asks first: Cancel keeps the app, Stop all ends the terminal", async () => {
    await open();
    const term = await running(browser);
    await quitDialog();
    await click(button("Hủy", "Cancel"));
    await (await browser.$("aside")).waitForDisplayed({ timeout: 5000 });
    expect(alive(term.pid)).to.equal(true);

    await quitDialog();
    await clickAndQuit(browser, button("Dừng tất cả", "Stop all"));
    await until("the shell to end", 20000, () => !alive(term.pid));
    await until("the exit in the log", 10000, () => events().some((e) => e.session === term.session && e.type === "session.exited"));
  });

  it("a host that died shows the banner, and a new host and the tab start again by themselves", async () => {
    await open();
    const term = await running(browser);
    process.kill(term.host, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    // the banner recovers the host by itself (IKE-173)
    await banner.waitForExist({ timeout: 30000, reverse: true });
    const now = await running(browser);
    expect(now.host).to.not.equal(term.host);
    expect(events().some((e) => e.session === term.session && e.type === "state.reconciled")).to.equal(true);
    expect(hostInfo()?.pid).to.equal(now.host);
  });

  it("a host that cannot start is explained, and Try again works once the cause is gone", async () => {
    // a folder where the host's lock file must be: the host cannot take the lock
    mkdirSync(join(dataDir, "host.lock"));
    browser = await openApp();
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 60000 });
    expect(await banner.getText()).to.match(/Host không chạy|host is not running/i);
    // the app may try again by itself (IKE-366): the cause goes only after those tries, so that the button is what recovers
    await until("the automatic tries to end", 60000, async () => {
      const counting = /Tự khôi phục sau|Recovering by itself/.test(await banner.getText());
      return !counting && (await (await banner.$("button")).isEnabled());
    });
    rmSync(join(dataDir, "host.lock"), { recursive: true });
    await (await banner.$("button")).click();
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect((await running(browser)).host).to.equal(hostInfo()?.pid);
  });
});
