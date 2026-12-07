import { remote } from "webdriverio";
import { spawn, type ChildProcess } from "child_process";
import { connect } from "net";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "fs";
import { homedir, userInfo } from "os";
import { join } from "path";

/** The debug build's data folder (a release build uses `.iketerm`): the host, its log and the saved tabs live here. */
export const dataDir = join(homedir(), ".iketerm-dev");

export const appBinaryPath = process.env.APP_BINARY_PATH ?? "";
if (!appBinaryPath || !existsSync(appBinaryPath)) throw new Error(`APP_BINARY_PATH not set or binary not found at ${appBinaryPath}`);

/** macOS: no driver exists for WKWebView, so the app is built with an embedded WebDriver server (cargo feature `webdriver`, IKE-124). */
const embedded = process.platform === "darwin";
const embeddedPort = Number(process.env.TAURI_WEBDRIVER_PORT ?? 4445);
let appProcess: ChildProcess | null = null;
let appExit: string | null = null;

/** Stops the app process the tests started, if one still runs. */
async function killApp() {
  const p = appProcess;
  appProcess = null;
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  p.kill("SIGTERM");
  const end = Date.now() + 5000;
  while (p.exitCode === null && p.signalCode === null && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
}

/** When the page last saved the open tabs (0: never). The page does so as soon as it runs. */
const savedAt = () => {
  try {
    return statSync(join(dataDir, "session.json")).mtimeMs;
  } catch {
    return 0;
  }
};

/** Starts the app (macOS) with its embedded WebDriver server and waits until the server answers and the page runs. */
async function startEmbedded() {
  await killApp();
  appExit = null;
  const before = savedAt();
  const p = spawn(appBinaryPath, [], { env: { ...process.env, TAURI_WEBDRIVER_PORT: String(embeddedPort) }, stdio: "ignore" });
  appProcess = p;
  p.on("exit", (code, signal) => (appExit = `exit ${code ?? signal}`));
  const end = Date.now() + 60000;
  for (;;) {
    if (appExit) throw new Error(`the app ended before its WebDriver server answered (${appExit})`);
    try {
      const r = await fetch(`http://127.0.0.1:${embeddedPort}/status`);
      if (r.ok) break;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`no WebDriver server on port ${embeddedPort}: was the app built with --features webdriver?`);
    await new Promise((r) => setTimeout(r, 300));
  }
  // The server answers before the window has loaded its page, and a command that reaches a window with no page yet ends the app (wry reads
  // the URL of the web view and finds none). The page saves the open tabs as it starts: that is the sign it runs.
  const ready = Date.now() + 20000;
  while (savedAt() <= before && Date.now() < ready) {
    if (appExit) throw new Error(`the app ended while its page loaded (${appExit})`);
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 500));
}

/** Opens the app under the driver. Each call is a new app process; closing the session ends it. */
export async function openApp(): Promise<any> {
  if (embedded) await startEmbedded();
  const browser = await remote({
    automationProtocol: "webdriver",
    hostname: "127.0.0.1",
    port: embedded ? embeddedPort : 4444,
    path: "/",
    // info prints every command with its arguments; a run that passes a secret sets WDIO_LOG_LEVEL=warn
    logLevel: (process.env.WDIO_LOG_LEVEL as "info" | "warn" | undefined) ?? "info",
    // Linux: tauri-driver in front of WebKitWebDriver. Windows: msedgedriver itself (its verbose log is kept by
    // the workflow), with the capabilities tauri-driver would send. macOS: the server inside the app, which takes no capabilities.
    // WebdriverIO 9 asks for BiDi by default; all of them reject it.
    capabilities: (embedded
      ? { "wdio:enforceWebDriverClassic": true }
      : process.platform === "win32"
        ? { browserName: "webview2", "ms:edgeOptions": { binary: appBinaryPath, webviewOptions: {} }, "wdio:enforceWebDriverClassic": true }
        : { "tauri:options": { application: appBinaryPath }, "wdio:enforceWebDriverClassic": true }) as any,
  });
  await browser.pause(2000);
  return browser;
}

export async function closeApp(browser: any) {
  try {
    await browser.deleteSession();
  } catch {
    // the app may be gone already
  }
  if (embedded) await killApp();
}

/** Calls a Tauri command from the page. */
export async function invoke<T = any>(browser: any, command: string, args: object = {}): Promise<T> {
  const r = await browser.executeAsync(
    (cmd: string, a: object, done: (r: { ok?: unknown; err?: string }) => void) => {
      (window as any).__TAURI_INTERNALS__.invoke(cmd, a).then(
        (ok: unknown) => done({ ok }),
        (e: unknown) => done({ err: String(e) }),
      );
    },
    command,
    args,
  );
  if (r.err !== undefined) throw new Error(`${command}: ${r.err}`);
  return r.ok as T;
}

export const hostInfo = (): { pid: number } | null => {
  try {
    return JSON.parse(readFileSync(join(dataDir, "host.json"), "utf8"));
  } catch {
    return null;
  }
};

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function until<T>(what: string, ms: number, f: () => T | Promise<T>): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await f();
      if (v) return v as NonNullable<T>;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`gave up waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** Every line of the host's event log, oldest first. */
export function events(): { type: string; session: string | null; data: any }[] {
  const dir = join(dataDir, "events");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean))
    .map((l) => JSON.parse(l));
}

/**
 * Ends the host of `dir` and the terminals it runs, as the app's own "Stop all" does: by the host's own `shutdown` command (framed JSON over
 * its socket, with the token of host.json). A host killed from outside would leave its shells running. Windows (a named pipe) gets the plain kill.
 */
export async function stopHost(dir: string = dataDir) {
  // A mocha `afterEach` runs even when the `beforeEach` before it refused to go on: with the developer's own data it must do nothing.
  if (dir === dataDir && !dataIsSafeToWipe()) return;
  let info: { pid: number; token: string };
  try {
    info = JSON.parse(readFileSync(join(dir, "host.json"), "utf8"));
  } catch {
    return;
  }
  if (process.platform !== "win32") {
    await new Promise<void>((done) => {
      const frame = (o: object) => {
        const body = Buffer.from(JSON.stringify(o));
        const head = Buffer.alloc(4);
        head.writeUInt32BE(body.length);
        return Buffer.concat([head, body]);
      };
      const sock = connect(join(dir, "host.sock"));
      sock.on("error", () => done());
      sock.on("close", () => done());
      sock.on("connect", () => {
        sock.write(frame({ t: "req", id: 1, cmd: "hello", args: { proto: 1, token: info.token, client: "desktop", version: "e2e" } }));
        sock.write(frame({ t: "req", id: 2, cmd: "shutdown", args: { mode: "kill" } }));
      });
      setTimeout(() => (sock.destroy(), done()), 15000);
    });
  }
  await until("the host to end", 20000, () => !alive(info.pid)).catch(() => {
    try {
      process.kill(info.pid, "SIGKILL");
    } catch {
      // gone
    }
  });
}

/**
 * These tests delete the debug build's data folder (~/.iketerm-dev, which a developer's own Dev app uses) and stop its host with the terminals
 * it runs: so they run only on a CI runner, with a HOME of their own (`HOME=$(mktemp -d) npx mocha`), or when asked for on purpose.
 */
const dataIsSafeToWipe = () => !!process.env.CI || homedir() !== userInfo().homedir || process.env.IKETERM_E2E_RESET === "1";

/** Refuses, loudly, to go on against data that is not safe to wipe. Called before anything opens the app or touches the folder. */
export function assertDataIsSafe() {
  if (!dataIsSafeToWipe()) {
    throw new Error(`these tests delete ${dataDir} and stop its host: run them on CI or with a HOME of their own, or set IKETERM_E2E_RESET=1 to do it here`);
  }
}

/** A clean start: the host of an earlier test is stopped, and its folder (log, saved tabs) is gone. */
export async function reset() {
  assertDataIsSafe();
  const host = hostInfo();
  if (host) {
    try {
      process.kill(host.pid, "SIGKILL");
    } catch {
      // already gone
    }
    await until("the old host to end", 10000, () => !alive(host.pid)).catch(() => {});
  }
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  mkdirSync(dataDir, { recursive: true });
}

/** A button of the open dialog by its text, in Vietnamese or English (other buttons of the page may carry the same words). */
export const button = (vi: string, en: string) => `//*[@role="dialog"]//button[contains(., "${vi}") or contains(., "${en}")]`;

/**
 * Clicks a button of the quit dialog and waits for the app to go. A click that quits the app may be answered by the driver with "invalid
 * session", or (the embedded macOS driver goes with the app) by a refused connection; any other error is a failed click, and an app that is still there afterwards means the click did not land.
 */
export async function clickAndQuit(browser: any, xpath: string) {
  try {
    await browser.execute((b: HTMLElement) => b.click(), await browser.$(xpath));
  } catch (e) {
    if (!/invalid session|session (is )?deleted|not connected|no such window|disconnected|target window already closed|ECONNREFUSED/i.test(String(e))) throw e;
  }
  await until("the app to quit", 30000, async () => {
    try {
      await browser.getTitle();
      return false;
    } catch {
      return true;
    }
  });
}

/**
 * Whether the element at an XPath takes up room on the page. WebDriver's own "displayed" of the embedded macOS driver says no to anything
 * with `position: fixed` (it asks for an offsetParent), so the page is asked directly.
 */
export const shown = (browser: any, xpath: string): Promise<boolean> =>
  browser.execute((x: string) => {
    const el = document.evaluate(x, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as HTMLElement | null;
    return !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }, xpath);

/**
 * Types a line into the first terminal. Where the driver can press keys (Linux, Windows) they go through the page's own terminal. The
 * embedded driver of macOS sends each key twice to xterm ("echo" arrives as "eechhoo"), so there the line is written to the terminal's
 * session through the app, which is the same path the page's own input takes after xterm.
 */
export async function typeLine(browser: any, text: string) {
  if (embedded) {
    const id = (await invoke(browser, "host_status")).sessions?.find((s: any) => s.observed === "running")?.session;
    if (!id) throw new Error("no running terminal to type into");
    await invoke(browser, "pty_write", { id, data: `${text}\r` });
    return;
  }
  await browser.execute(() => (document.querySelector(".xterm-helper-textarea") as HTMLTextAreaElement | null)?.focus());
  await browser.keys(text.split(""));
  await browser.keys(["Enter"]);
}

/** What the first terminal printed so far, for a failure message: asks the host to send it again and collects what the page is sent. */
export async function printed(browser: any): Promise<string> {
  const id = (await invoke(browser, "host_status")).sessions?.[0]?.session;
  if (!id) return "(no session)";
  await browser.execute((session: string) => {
    const w = window as any;
    w.__seen = "";
    const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: string }) => (w.__seen += e.payload));
    w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: `pty-data:${session}`, target: { kind: "Any" }, handler });
  }, id);
  await invoke(browser, "pty_attach", { id, sinceSeq: 0 });
  await browser.pause(1500);
  return (await browser.execute(() => (window as any).__seen as string)).slice(-600);
}

/** The running session of the first tab, as the host reports it. */
export async function running(browser: any) {
  return until("a running session", 40000, async () => {
    const s = await invoke(browser, "host_status");
    const one = s.sessions?.find((x: any) => x.observed === "running" && x.pid);
    return one ? { host: s.pid as number, session: one.session as string, pid: one.pid as number } : null;
  });
}
