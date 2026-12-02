import { remote } from "webdriverio";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "fs";
import { homedir } from "os";
import { join } from "path";

/** The debug build's data folder (a release build uses `.iketerm`): the host, its log and the saved tabs live here. */
export const dataDir = join(homedir(), ".iketerm-dev");

export const appBinaryPath = process.env.APP_BINARY_PATH ?? "";
if (!appBinaryPath || !existsSync(appBinaryPath)) throw new Error(`APP_BINARY_PATH not set or binary not found at ${appBinaryPath}`);

/** Opens the app under the driver. Each call is a new app process; closing the session ends it. */
export async function openApp(): Promise<any> {
  const browser = await remote({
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
  await browser.pause(2000);
  return browser;
}

export async function closeApp(browser: any) {
  try {
    await browser.deleteSession();
  } catch {
    // the app may be gone already
  }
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

/** A clean start: the host of an earlier test is stopped, and its folder (log, saved tabs) is gone. */
export async function reset() {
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
