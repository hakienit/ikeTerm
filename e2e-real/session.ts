import { remote } from "webdriverio";
import { execFileSync, spawn, type ChildProcess } from "child_process";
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
async function startEmbedded(waitForTab: boolean) {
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
  // A test that holds the host back gets no saved tab before the release, and no other sign of the page: a fixed wait is all there is.
  if (!waitForTab) return void (await new Promise((r) => setTimeout(r, 5000)));
  const ready = Date.now() + 20000;
  while (savedAt() <= before && Date.now() < ready) {
    if (appExit) throw new Error(`the app ended while its page loaded (${appExit})`);
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 500));
}

/**
 * IKE-365: some app starts on Windows take 5 to 20 s. Prints one line for every start with where the time went, before a later `reset()`
 * wipes the data folder. Times and pids only (host.json holds a token). Never throws.
 */
async function measureStart(browser: any, launched: number) {
  // 5 s only, or a start too slow for the spec's own wait would pass; a frozen page holds the driver's call longer, and that is measured.
  // The banner: a start that is meant to have no terminal must not be waited for.
  const seen = await until("the terminal", 5000, () =>
    browser.execute(() =>
      document.querySelector(".xterm") ? "terminal" : document.querySelector('[data-testid="host-lost-banner"]') ? "host-lost banner" : "",
    ),
  ).catch(() => "no terminal");
  const ready = Date.now();
  let all: { ts: string; type: string; host: number }[] = [];
  let db = NaN;
  try {
    all = events() as unknown as typeof all;
    db = statSync(join(dataDir, "host.db")).birthtimeMs;
  } catch {
    // no database yet, or a line of the log that is still being written: its marks print as "-"
  }
  const first = (re: RegExp) => all.find((e) => re.test(e.type) && Date.parse(e.ts) >= launched);
  const started = first(/^host\.started$/);
  const session = first(/^(client|session)\./);
  const marks: [string, number][] = [
    ["host.db made", db >= launched ? db : NaN], // one from before the launch says nothing about this start
    ["host.started", started ? Date.parse(started.ts) : NaN],
    ["first session event", session ? Date.parse(session.ts) : NaN],
    [seen, ready],
  ];
  let from = launched;
  const parts = marks.map(([name, at]) => {
    if (Number.isNaN(at)) return `${name} -`;
    const gap = Math.round(at - from);
    from = at;
    return `${name} +${gap}`;
  });
  const host = started ? `new host ${started.host}` : `host ${hostInfo()?.pid ?? "missing"} already there`;
  console.log(`      app start (IKE-365) ${new Date(launched).toISOString()}: ${ready - launched} ms, ${host}: ${parts.join(", ")}`);
}

/** Opens the app under the driver. Each call is a new app process; closing the session ends it. */
export async function openApp({ waitForTerminal = true } = {}): Promise<any> {
  const launched = Date.now();
  if (embedded) await startEmbedded(waitForTerminal);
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
  try {
    await browser.pause(2000);
    // after the pause, as the specs' first command always was: the time found is never under 2 s after the driver's session
    if (waitForTerminal) await measureStart(browser, launched);
    // V3-7: the real host keeps records, so the one-time notice would lie over the corner of the window in every spec.
    // `slow-host` does not wait for the terminal, so the page may still be blank: the flag goes in once the app has drawn.
    // Flag and press (its last button, "Đã hiểu") are one script: with the flag set the notice can go by itself, and a handle to its button is then stale.
    await until("the app's page", 30000, () =>
      browser.execute(() => {
        if (!document.querySelector("#root")?.childElementCount) return false;
        localStorage.setItem("iketerm.recordsTold", "1");
        document.querySelector<HTMLElement>('[data-testid="records-notice"] button:last-of-type')?.click();
        return true;
      }),
    );
  } catch (e) {
    // the driver takes one session: one left open would fail every later spec
    await closeApp(browser);
    throw e;
  }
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

/** Process groups of every descendant of `pid`, minus the host's own group and this harness's (never kill those). */
function descendantGroups(pid: number): number[] {
  if (process.platform === "win32") return [];
  try {
    const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid="], { encoding: "utf8" })
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number))
      .filter((r) => r.length === 3 && r.every(Number.isFinite));
    const pgidOf = (p: number) => rows.find((r) => r[0] === p)?.[2];
    const skip = new Set([pgidOf(pid), pgidOf(process.pid), 0, 1]);
    const tree = new Set([pid]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [p, pp] of rows) if (tree.has(pp) && !tree.has(p)) grew = !!tree.add(p);
    }
    tree.delete(pid);
    return [...new Set(rows.filter((r) => tree.has(r[0])).map((r) => r[2]))].filter((g) => !skip.has(g));
  } catch {
    return [];
  }
}

/**
 * Removes a folder, asking again for 20 s while a program that is ending still has it open (Windows). `maxRetries` of `rmSync` does not cover
 * this: a folder that is busy at the first try is thrown at once.
 */
export function removeFolder(path: string) {
  const began = Date.now();
  let busy = "";
  for (;;) {
    try {
      rmSync(path, { recursive: true, force: true });
      if (Date.now() - began > 1000) console.log(`${path} was busy (${busy}) for ${Date.now() - began} ms`);
      return;
    } catch (e: any) {
      if (!["EBUSY", "ENOTEMPTY", "EPERM"].includes(e.code) || Date.now() - began > 20000) throw e;
      busy = e.code;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

/**
 * Ends the host of `dir` by its pid (host.json). It no longer sends the token `shutdown`: since H5 (IKE-277, AC23) a host refuses `shutdown`
 * to a connection that has not proven itself as a Desktop, and this harness holds no Desktop key and signs nothing, so the command would
 * be refused and every call would wait for its answer before the kill. The host's terminals end with it (their pty closes).
 */
export async function stopHost(dir: string = dataDir) {
  // A mocha `afterEach` runs even when the `beforeEach` before it refused to go on: with the developer's own data it must do nothing.
  if (dir === dataDir && !dataIsSafeToWipe()) return;
  let info: { pid: number };
  try {
    info = JSON.parse(readFileSync(join(dir, "host.json"), "utf8"));
  } catch {
    return;
  }
  // The host has no SIGTERM handler, so a headless `claude -p` run (its own process group) would outlive it and spend real tokens until it
  // hits a broken pipe: find the host's descendants and their groups before the kill. macOS/Linux only (`ps`); on Windows this is a no-op.
  const groups = descendantGroups(info.pid);
  try {
    process.kill(info.pid, "SIGTERM");
  } catch {
    return; // gone
  }
  for (const g of groups) {
    try {
      process.kill(-g, "SIGTERM");
    } catch {
      // gone
    }
  }
  await until("the host to end", 5000, () => !alive(info.pid)).catch(() => {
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
  removeFolder(dataDir);
  mkdirSync(dataDir, { recursive: true });
}

/**
 * Waits for the open dialog. It looks anew each time, and takes nothing while a closed dialog is still on its way out: that one keeps
 * `role="dialog"` until its exit ends, and the driver reports no stale element for a node that left the page, so one held on to stays hidden.
 */
export async function dialogShown(browser: any) {
  await until("the dialog to show", 10000, async () => {
    if (await browser.execute(() => !!document.querySelector('[role="dialog"][data-state="closed"]'))) return false;
    return (await browser.$('//*[@role="dialog"]')).isDisplayed();
  });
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

/** What a terminal (absent: the first) printed so far, for a failure message: asks the host to send it again and collects what the page is sent. */
export async function printed(browser: any, session?: string): Promise<string> {
  const id = session ?? (await invoke(browser, "host_status")).sessions?.[0]?.session;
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
