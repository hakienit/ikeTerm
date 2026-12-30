import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "fs";
import { homedir, userInfo } from "os";
import { join } from "path";
import { until } from "./session.ts";

/**
 * Helpers of the V2 specs (`definitions.spec.ts`, `org.spec.ts`, `qa/v2-local.qa.ts`; IKE-354). The V2 commands answer a refusal as an object
 * `{ code, message }`, which `invoke` of `session.ts` would turn into "[object Object]": `refused` keeps both.
 */
export type Refusal = { code: string; message: string };

/** Calls a Tauri command from the page and gives back what it answered or the refusal it raised, whole. */
export async function attempt(browser: any, command: string, args: object = {}): Promise<{ ok?: any; err?: Refusal }> {
  const r = await browser.executeAsync(
    (cmd: string, a: object, done: (r: { ok?: unknown; err?: unknown }) => void) => {
      (window as any).__TAURI_INTERNALS__.invoke(cmd, a).then(
        (ok: unknown) => done({ ok }),
        (e: unknown) => done({ err: e }),
      );
    },
    command,
    args,
  );
  if (r.err === undefined) return { ok: r.ok };
  const e: any = r.err;
  return { err: typeof e === "object" && e ? { code: String(e.code ?? ""), message: String(e.message ?? "") } : { code: "", message: String(e) } };
}

/** Like `invoke`, but a refusal of a V2 command keeps its code and the host's text instead of "[object Object]". */
export async function call<T = any>(browser: any, command: string, args: object = {}): Promise<T> {
  const r = await attempt(browser, command, args);
  if (r.err) throw new Error(`${command}: ${r.err.code} ${r.err.message}`);
  return r.ok as T;
}

/** The refusal a command gives; fails the test when the command goes through. */
export async function refused(browser: any, command: string, args: object = {}): Promise<Refusal> {
  const r = await attempt(browser, command, args);
  if (!r.err) throw new Error(`${command} was not refused`);
  return r.err;
}

/** A folder of its own under the home folder (a foreign HOME on a run here, the runner's on CI), given the way the host stores it. */
export function tempFolder(name: string): string {
  const base = join(homedir(), "ikt-e2e-v2");
  mkdirSync(base, { recursive: true });
  return realpathSync.native(mkdtempSync(join(base, `${name}-`)));
}

/** Removes the folders `tempFolder` made (call it in an `after`). */
export function removeTempFolders() {
  rmSync(join(homedir(), "ikt-e2e-v2"), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

/**
 * A spec that approves a rule on an agent of the `claude` runtime must never run where a rule could start a real `claude` on a developer's own
 * data: on CI, or under a home folder of its own, and nowhere else (`IKETERM_E2E_RESET=1` is not enough).
 */
export function requireSafeHome() {
  if (!process.env.CI && homedir() === userInfo().homedir) {
    throw new Error("this spec approves rules on agents of the claude runtime: run it on CI or with a HOME of its own (HOME=$(mktemp -d))");
  }
}

/** The model every Role of these specs names, so that a run that could ever start would use the cheap one. */
export const HAIKU = "claude-haiku-5-5";

/** A git repo with one commit, so the host takes it as a repo. */
export function tempRepo(name: string): string {
  const dir = tempFolder(name);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=qa", "-c", "user.email=qa@example.invalid", ...a], { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "start");
  return dir;
}

// ---- the screen. The embedded driver of macOS takes no native click and doubles keys, so a click is the page's own `click` and a field is set the way React reads it.

/** Vietnamese is the language the words below are in; the page takes it from `localStorage` and the language of the system otherwise. */
export async function useVietnamese(browser: any) {
  await browser.execute(() => localStorage.setItem("iketerm.lang", "vi"));
  await reloadPage(browser);
}

/**
 * Reloads the page and waits for the NEW page: the old one is marked first, so a read that is answered before the reload took effect (the old page
 * still holds the terminal) is not taken for the new page.
 */
export async function reloadPage(browser: any) {
  await browser.execute(() => {
    (window as any).__old = 1;
  });
  await browser.refresh();
  await until("the page to load again", 30000, () => browser.execute(() => !(window as any).__old && !!document.querySelector(".xterm")));
}

/** The element with this accessible name (`aria-label`), in any tag. */
export const labelled = (name: string, tag = "*") => `//${tag}[@aria-label="${name}"]`;
/** An element of this tag whose accessible name is `name`: its label, its title or its text. */
export const named = (tag: string, name: string) => `//${tag}[@aria-label="${name}" or @title="${name}" or normalize-space(.)="${name}"]`;
/** A button whose own text starts with `text`. */
export const buttonText = (text: string) => `//button[starts-with(normalize-space(.), "${text}")]`;

export async function exists(browser: any, xpath: string): Promise<boolean> {
  return browser.execute((x: string) => !!document.evaluate(x, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue, xpath);
}

/** Clicks with the page's own `click`, once the element is there. */
export async function click(browser: any, xpath: string) {
  const el = await browser.$(xpath);
  await el.waitForExist({ timeout: 20000 });
  await browser.execute((b: HTMLElement) => b.click(), el);
}

/** Sets a text field or text area as React reads it (the native setter, then an `input` event). */
export async function setValue(browser: any, xpath: string, value: string) {
  const el = await browser.$(xpath);
  await el.waitForExist({ timeout: 20000 });
  await browser.execute(
    (e: HTMLInputElement | HTMLTextAreaElement, v: string) => {
      const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(e, v);
      e.dispatchEvent(new Event("input", { bubbles: true }));
    },
    el,
    value,
  );
}

/** What a reader sees in the element: its text, and the placeholder, name and title of the controls inside. */
export const textOf = (browser: any, xpath: string): Promise<string> =>
  browser.execute((x: string) => {
    const el = document.evaluate(x, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as HTMLElement | null;
    return el ? el.innerText : "";
  }, xpath);

/** Settings > Framework > Role (the Roles screen). */
export async function openRoles(browser: any) {
  await click(browser, named("button", "Cài đặt"));
  await click(browser, `${labelled("Mục cài đặt")}//button[starts-with(normalize-space(.), "Framework")]`);
  await click(browser, `${labelled("Phần của Framework")}//button[starts-with(normalize-space(.), "Role")]`);
}

/** The field of the `<label>` whose own text is `label`: the one its `for` names, or the one the label wraps; inside `within`. */
export const fieldOf = (label: string, within = "") =>
  `(${within}//*[@id=(//label[normalize-space(.)="${label}"]/@for)] | ${within}//label[normalize-space(text()[1])="${label}"]//*[self::input or self::textarea or self::select])[1]`;

// ---- the host's side of an organisation: agents, Đội, departments, Việc

type Over = { runtime?: string; ceiling?: object; budget?: object };
/** An agent definition that can be made available (a run mode, a permission mode and a bound on time); `claude` is the runtime a rule may use. */
export const agentLimits = (over: Over = {}) => ({
  runtime: over.runtime ?? "claude",
  ceiling: { modes: ["headless"], permissionModes: ["default"], allow: ["Read"], ...over.ceiling },
  budget: { maxSeconds: 120, maxTurns: 5, ...over.budget },
});

/** The Roles (with an instruction) and an available definition each, on the host. Gives the definitions as they read. */
export async function seedAgents(browser: any, ids: string[], over: Over = {}) {
  // `framework_import` works once on a host that has no workflow yet; a Role may be saved at any time
  for (const id of ids) await call(browser, "role_save", { role: { id, name: `Agent ${id}`, instruction: `You are ${id}.`, model: HAIKU } });
  const out: any[] = [];
  for (const role of ids) {
    const made = (await call(browser, "host_agent_def_save", { args: { role, version: 0, limits: agentLimits(over) } })).agent;
    out.push((await call(browser, "host_agent_def_move", { args: { role, version: made.version, to: "available" } })).agent);
  }
  return out;
}

export const saveDepartment = async (browser: any, name: string, lead: string, extra: object = {}) =>
  (await call(browser, "host_department_save", { args: { version: 0, name, lead, ...extra } })).department;
export const saveTeam = async (browser: any, name: string, lead: string, members: string[], department?: string) =>
  (await call(browser, "host_team_save", { args: { version: 0, name, lead, members, ...(department ? { department } : {}) } })).team;

/** A Việc in a repo, given to an agent, an Đội or a use (a typed target), in the status asked (Chưa giao by default, as a Việc is given there). */
export async function giveViec(browser: any, repo: string, title: string, target?: { kind: "agent" | "team" | "use"; id: string }, status = "todo") {
  const made = (await call(browser, "host_item_create", { args: { title, type: "task", status, repo, ...(target ? { assigneeTarget: target } : {}) } })).item;
  return made;
}

/** Opens a Radix trigger (a menu, a select): it opens on the pointer going down, which a page `click` does not send. */
export async function pressDown(browser: any, xpath: string) {
  const el = await browser.$(xpath);
  await el.waitForExist({ timeout: 20000 });
  await browser.execute(
    (b: HTMLElement) => b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })),
    el,
  );
}

/** Chooses an option of a Radix select (a `PickSelect`): opens it, then presses Enter on the option, which selects it and closes the list. */
export async function choose(browser: any, label: string, option: string) {
  const trigger = `//button[@role="combobox"][@aria-label="${label}"]`;
  await pressDown(browser, trigger);
  const item = `//*[@role="option"][normalize-space(.)="${option}"]`;
  await (await browser.$(item)).waitForExist({ timeout: 10000 });
  await browser.execute(
    (b: HTMLElement) => b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })),
    await browser.$(item),
  );
  await until(`"${option}" to be chosen in "${label}"`, 10000, async () =>
    browser.execute(
      (x: string, o: string) =>
        ((document.evaluate(x, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as HTMLElement | null)?.innerText ?? "").includes(o),
      trigger,
      option,
    ),
  );
}

/** A workflow of one stage and one step on the host, at any time (`framework_import` works only on a host with no workflow). */
export const saveWorkflow = (browser: any, id: string, roleId: string, task: string) =>
  call(browser, "workflow_save", {
    workflow: {
      id,
      name: `Flow ${id}`,
      description: "",
      stages: [{ id: "s1", name: "S1", arrangement: "sequence", mode: "auto", steps: [{ id: "a", role: roleId, task }], fixLoop: null, gate: "" }],
    },
  });

/** The Việc layout of the Agents view, on screen (the page is reloaded so that it reads the host again). */
export async function openViecView(browser: any) {
  await browser.execute(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  await reloadPage(browser);
  await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Agents"]`);
  await click(browser, `${labelled("Cách xem")}//button[normalize-space(.)="Việc"]`);
  await until("the Việc board", 30000, () => exists(browser, '//*[@data-testid="viec-view"]'));
}

/** Records the commands the page sends to the host from now on, with the text of the body where it is text: `window.__ipc` holds `{ cmd, body }`. */
export async function watchIpc(browser: any) {
  await browser.execute(() => {
    const w = window as any;
    w.__ipc = [];
    const fetched = w.fetch.bind(w);
    const text = (b: unknown): string => {
      if (typeof b === "string") return b;
      if (b instanceof ArrayBuffer) return new TextDecoder().decode(b);
      if (ArrayBuffer.isView(b)) return new TextDecoder().decode(b as ArrayBufferView);
      return "";
    };
    w.fetch = (input: any, ...rest: any[]) => {
      const url = String(input?.url ?? input);
      if (/ipc/.test(url)) w.__ipc.push({ cmd: decodeURIComponent(url.split("?")[0].split("/").pop() ?? ""), body: text(rest[0]?.body ?? input?.body) });
      return fetched(input, ...rest);
    };
  });
}
export const ipcSeen = (browser: any): Promise<{ cmd: string; body: string }[]> => browser.execute(() => (window as any).__ipc ?? []);
