import { expect } from "chai";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { createServer, type Server, type Socket } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { closeApp, dataDir, hostInfo, invoke, openApp, reset, stopHost, until } from "./session.ts";

/**
 * IKE-366 (docs/host-wait-spec.md AC 10): while the host has not answered, the window works. The test is the slow host: a server on the
 * host's socket or pipe that takes the app's hello and never answers. When it goes, with its `host.json`, the app starts its real host.
 * The app gives a start 30 s from the first try, so everything before the release has to fit in that.
 */

/** A pid no process has: `reset` and `stopHost` kill the pid of `host.json`. */
const NO_PID = 2147483646;

/** `transport::socket_path` and `transport::pipe_name` (FNV-1a of the lower-cased folder path). */
function address() {
  if (process.platform !== "win32") return join(dataDir, "host.sock");
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(dataDir.toLowerCase())) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return `\\\\.\\pipe\\iketerm-host-${h.toString(16).padStart(16, "0")}`;
}

describe("a slow host does not freeze the window (IKE-366)", function () {
  this.timeout(180000);
  let browser: any;
  let server: Server | null = null;
  const sockets: Socket[] = [];
  let asked = 0;

  function leave() {
    if (!server) return;
    // the file first: the app's real host, which writes its own, may start as soon as the sockets close
    rmSync(join(dataDir, "host.json"), { force: true });
    for (const s of sockets) s.destroy();
    server.close();
    server = null;
  }

  before(async () => {
    await reset();
    // a tab of the last run: the tab opened while the app waits must live beside it
    const saved = { tabs: [{ id: "saved-tab", title: "Shell", command: [], repo: null, cwd: null }], active: 0 };
    writeFileSync(join(dataDir, "session.json"), JSON.stringify(saved));
    server = createServer((socket) => {
      sockets.push(socket);
      socket.on("data", () => asked++);
      socket.on("error", () => {});
    });
    await new Promise<void>((done, failed) => server!.once("error", failed).listen(address(), done));
    const info = { proto: 1, pid: NO_PID, token: "not-a-real-token", startedAt: new Date().toISOString(), version: "0.0.0" };
    writeFileSync(join(dataDir, "host.json"), JSON.stringify(info));
    browser = await openApp({ waitForTerminal: false });
    await browser.setTimeout({ script: 15000 });
  });

  after(async () => {
    leave();
    if (browser) await closeApp(browser);
    await stopHost();
  });

  const exists = (selector: string): Promise<boolean> => browser.execute((s: string) => !!document.querySelector(s), selector);
  const terminals = (): Promise<number> => browser.execute(() => document.querySelectorAll(".xterm-helper-textarea").length);

  it("the window works while the host has not answered, and a tab opened and typed into meanwhile gets the text once, in order", async () => {
    await until("the app's hello", 10000, () => asked > 0);
    const before = Date.now();
    expect(await invoke(browser, "load_config")).to.be.an("object");
    expect(Date.now() - before, "load_config waited for the host").to.be.lessThan(3000);
    await until("the line that says the host is starting", 10000, () => exists('[data-testid="host-starting"]'));
    expect(await terminals(), "a terminal before the user asked for one").to.equal(0);

    // the launcher by its shortcut, then a click on its Shell entry
    await browser.execute((mac: boolean) => {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyT", metaKey: mac, ctrlKey: !mac, shiftKey: !mac, bubbles: true }));
    }, process.platform === "darwin");
    await until("the launcher", 5000, () => exists('[role="dialog"] [role="option"]'));
    await browser.execute(() => {
      const options = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="option"]')];
      options.find((o) => o.textContent?.includes("Shell"))?.click();
    });
    await until("the new tab's terminal", 5000, async () => (await terminals()) === 1);
    // nothing outside the page tells when the tab has asked for its process (it listens first), and input sent before that is lost
    await browser.pause(1000);

    // No key is pressed: each character goes into xterm's own input as its own event, so as its own `pty_write`, on every OS alike.
    const sent = "abcdefghijklmnopqrstuvwxyz-0123456789";
    const out = join(tmpdir(), `iketerm-e2e-slow-host-${process.pid}.txt`);
    rmSync(out, { force: true });
    await browser.execute((line: string) => {
      const input = ((window as any).__typed = document.querySelector(".xterm-helper-textarea")!);
      for (const data of line) input.dispatchEvent(new InputEvent("input", { data, inputType: "insertText", bubbles: true }));
    }, `echo ${sent} >> "${out}"\r`);
    const after = Date.now();
    expect(await invoke(browser, "load_config"), "the app after typing").to.be.an("object");
    expect(Date.now() - after, "load_config waited for the host, after typing").to.be.lessThan(3000);
    // another click works: Settings opens over the terminals
    await browser.execute(() => {
      const buttons = [...document.querySelectorAll<HTMLElement>('button[aria-label="Cài đặt"], button[aria-label="Settings"]')];
      (buttons.find((b) => b.getClientRects().length) ?? buttons[0])?.click();
    });
    await until("Settings to open", 5000, () => exists('section[aria-label="Cài đặt"], section[aria-label="Settings"]'));
    expect(existsSync(out), "nothing runs before the host is there").to.equal(false);
    expect(await exists('[data-testid="host-lost-banner"]'), "the start had already failed: the release came too late").to.equal(false);

    leave();
    await until("the typed command to run", 40000, () => existsSync(out) && statSync(out).size > 0);
    // a second run of it would append a second line
    await browser.pause(2000);
    // PowerShell writes UTF-16 with a BOM; keeping ASCII reads both encodings
    expect(readFileSync(out, "latin1").replace(/[^\x21-\x7e]/g, "")).to.equal(sent);
    expect(hostInfo()?.pid, "the host is the app's own").to.not.equal(NO_PID);
    await until("the quiet line to go", 10000, async () => !(await exists('[data-testid="host-starting"]')));
    expect(await terminals(), "the saved tab and the new one").to.equal(2);
    expect(await browser.execute(() => !!(window as any).__typed?.isConnected), "the tab opened while waiting is gone").to.equal(true);
  });
});
