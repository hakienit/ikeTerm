import { expect } from "chai";
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { alive, closeApp, dataDir, invoke, openApp, reset, stopHost, until } from "./session.ts";
import { click, exists, labelled, removeTempFolders, tempFolder, useVietnamese } from "./v2.ts";
/**
 * A remote host from the real app (Phase 5, docs/p5-remote-host-spec.md): the app talks to `iketerm-host` on "another machine" through the
 * `ssh` transport. There is no sshd on a runner, so a debug build reads `IKETERM_TEST_SSH`, which replaces the whole `ssh` command by
 * `iketerm-host proxy --data-dir <folder>`: the same child process, the same stdio framing and the same token step as over ssh, to a host
 * with a data folder of its own. A real `ssh` is tried by hand in QA. Commands go through the webview's own IPC, as in `workflows.spec.ts`.
 */
describe("ikeTerm remote host in the real app", function () {
  this.timeout(240000);
  const hostBinary = process.env.HOST_BINARY_PATH ?? "";
  // On Linux and Windows the app is started by a driver that began before mocha, so the workflow sets `IKETERM_TEST_SSH` for the whole step and
  // this spec reads the remote folder from it. Where it is not set (macOS starts the app itself; a run by hand) the spec sets it for its own app.
  const preset = process.env.IKETERM_TEST_SSH ? (JSON.parse(process.env.IKETERM_TEST_SSH) as string[]) : null;
  /** The data folder of the remote host: not the app's. A short path: a Unix socket path has a limit. */
  const remoteDir = preset ? preset[preset.length - 1] : join(tmpdir(), "ikt-remote-e2e");
  let browser: any;

  before(function () {
    if (!hostBinary || !existsSync(hostBinary)) this.skip();
  });
  beforeEach(async () => {
    browser = null;
    await reset();
    await stopHost(remoteDir);
    rmSync(remoteDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    mkdirSync(remoteDir, { recursive: true });
    if (!preset) process.env.IKETERM_TEST_SSH = JSON.stringify([hostBinary, "proxy", "--data-dir", remoteDir]);
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
    if (!preset) delete process.env.IKETERM_TEST_SSH;
    await stopHost();
    await stopHost(remoteDir);
  });
  after(() => rmSync(remoteDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));

  const remotePid = (): number | null => {
    try {
      return JSON.parse(readFileSync(join(remoteDir, "host.json"), "utf8")).pid;
    } catch {
      return null;
    }
  };
  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  const done = (result: string) =>
    JSON.stringify([
      { event: "started", runtime_session: "s-remote" },
      { event: "finished", outcome: "succeeded", result },
    ]);
  const answer = JSON.stringify({ summary: "remote ok", findings: [], trace: { branch: "remote-branch" } });
  const role = { id: "dev", name: "Dev", instruction: "You are Dev." };
  const flow = {
    id: "remote-flow",
    name: "Remote flow",
    description: "",
    stages: [
      { id: "build", name: "Build", arrangement: "sequence", mode: "auto", steps: [{ id: "a", role: "dev", task: done(answer) }], fixLoop: null, gate: "" },
    ],
  };
  /** The state word of a host's connection, asked for again until it says so. */
  const state = (hostId: string): Promise<{ state: string }> => invoke(browser, "host_connect", { hostId });

  it("is added in Settings' list, connects, runs a workflow on its own host, loses the host and connects to a new one", async () => {
    await open();
    // the list of Settings is kept in the app's data folder, with no way to say what program reaches the host
    const added = await invoke<{ id: string; name: string }[]>(browser, "remote_host_save", { host: { id: "", name: "Loop", destination: "me@loopback" } });
    expect(added.map((h) => h.name)).to.deep.equal(["Loop"]);
    const id = added[0].id;
    expect(JSON.parse(readFileSync(join(dataDir, "remote-hosts.json"), "utf8")).hosts[0]).to.not.have.any.keys("sshCommand", "password");

    // the test of a connection starts the host on the other side and says what it holds
    const probe = await invoke<any>(browser, "remote_host_probe", { host: { id, name: "Loop", destination: "me@loopback" } });
    expect(probe.ok, JSON.stringify(probe)).to.equal(true);
    expect(probe.caps).to.include.members(["tasks", "workflows"]);
    expect(probe.runtimes).to.include("fake");
    const first = await until("the remote host to run", 20000, () => remotePid());
    expect(first).to.not.equal(null);

    // connected: its own workflows (none yet), its own runs, and the Framework handed to it only when asked
    expect((await state(id)).state).to.equal("connected");
    expect(await invoke(browser, "workflow_list", { hostId: id })).to.deep.equal([]);
    await invoke(browser, "framework_import", { hostId: id, import: { roles: [role], workflows: [flow] } });
    expect((await invoke<any[]>(browser, "workflow_list", { hostId: id })).map((w) => w.id)).to.deep.equal(["remote-flow"]);
    // this machine's host is another host, and holds nothing of it
    expect(await invoke(browser, "workflow_list", {})).to.deep.equal([]);

    // a run on the remote host: the folder is a path there, nothing of this machine's environment goes
    const run = await invoke<any>(browser, "wfrun_start", {
      hostId: id,
      start: { workflow: "remote-flow", task: "Ship the fix", cwd: homedir(), runtime: "fake", env: { SECRET_FROM_HERE: "x" }, account: "/Users/me/.claude" },
    });
    await until("the remote run to end", 60000, async () => (await invoke<any>(browser, "wfrun_get", { hostId: id, id: run.id })).state === "done");
    expect((await invoke<any>(browser, "wfrun_get", { hostId: id, id: run.id })).trace.branch).to.equal("remote-branch");
    expect(await invoke(browser, "wfrun_list", {})).to.deep.equal([]);
    expect((await invoke<any[]>(browser, "wfrun_list", { hostId: id })).map((r) => r.id)).to.deep.equal([run.id]);
    // the run's Tasks are on the remote host, and none on this machine's
    expect((await invoke<any[]>(browser, "task_list", { hostId: id, limit: 50 })).length).to.be.greaterThan(0);
    expect(await invoke(browser, "task_list", { limit: 50 })).to.deep.equal([]);

    // the host on the other side ends (a crash, a restart): the app tells, connects again, and a new host answers
    process.kill(first as number, "SIGKILL");
    await until("a new remote host", 90000, () => {
      const now = remotePid();
      return now !== null && now !== first;
    });
    // the runs the old host held are in the new host's database (the folder is the same), asked through the same host id
    const again = await until("the app to be connected again", 60000, async () =>
      (await invoke<any[]>(browser, "wfrun_list", { hostId: id })).map((r) => r.id),
    );
    expect(again).to.deep.equal([run.id]);
    expect((await state(id)).state).to.equal("connected");

    // the Desktop's log: the host's id and what happened, never how it was reached
    const log = readFileSync(join(dataDir, "desktop.log"), "utf8");
    expect(log).to.match(new RegExp(`host=${id} connected`));
    expect(log).to.match(new RegExp(`host=${id} lost`));
    expect(log).to.not.include("proxy");
    expect(log).to.not.include(hostBinary);
    expect(log).to.not.include(remoteDir);
  });

  it("the Task view shows the Tasks of the remote host and their runs, and Hủy cancels one there", async () => {
    await open();
    const added = await invoke<{ id: string }[]>(browser, "remote_host_save", { host: { id: "", name: "Loop", destination: "me@loopback" } });
    const id = added[0].id;
    await until("the remote host to be connected", 60000, async () => (await state(id)).state === "connected");
    // two Tasks on the remote host, run there by the fake runtime (its script is the prompt): one ends with a result, one hangs
    const make = (title: string) => invoke<{ id: string }>(browser, "task_create", { hostId: id, title, prompt: "[]", cwd: homedir() });
    const run = (task: string, script: unknown[]) => invoke(browser, "execution_run", { hostId: id, task, runtime: "fake", prompt: JSON.stringify(script) });
    const get = (task: string) => invoke<any>(browser, "task_get", { hostId: id, id: task });
    const ok = await make("Remote done");
    await run(ok.id, [
      { event: "started", runtime_session: "s-ok" },
      { event: "finished", outcome: "succeeded", result: "REMOTE-RESULT-TEXT" },
    ]);
    await until("the first Task to succeed", 40000, async () => (await get(ok.id)).task.observed === "succeeded");
    const hang = await make("Remote hang");
    await run(hang.id, [{ event: "started", runtime_session: "s-hang" }, { event: "hang" }]);
    await until("the second Task to run", 40000, async () => (await get(hang.id)).task.observed === "running");

    const click = async (xpath: string) => {
      const el = await browser.$(xpath);
      await el.waitForExist({ timeout: 20000 });
      await browser.execute((b: HTMLElement) => b.click(), el);
    };
    const text = (vi: string, en: string) => `normalize-space(.)="${vi}" or normalize-space(.)="${en}"`;
    await click('//*[@role="group" and (@aria-label="Chế độ xem" or @aria-label="View")]//button[contains(., "Agents")]');
    // by its test id: in English the Việc view is named Task too
    await click('//button[.//*[@data-testid="view-hosttasks"]]');
    const view = '//*[@data-testid="host-tasks"]';
    // this machine's host holds none of them; when it is not so, say what the view showed
    const shown = async () =>
      String(
        await browser.execute(() => document.querySelector('[data-testid="host-tasks"]')?.textContent ?? "no view: " + document.body.innerText.slice(0, 600)),
      );
    await until("this machine's empty list", 20000, async () => /Host này chưa có Task nào|This host has no Task yet/.test(await shown())).catch(async (e) => {
      throw new Error(`${e}: ${await shown()}`);
    });
    // the host picker is a Radix select: opened and chosen with the keys a person would press
    await browser.execute((sel: string) => {
      const t = document.evaluate(sel, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as HTMLElement;
      t.focus();
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    }, `${view}//*[@role="combobox"]`);
    const option = await browser.$('//*[@role="option" and contains(., "Loop")]');
    await option.waitForExist({ timeout: 10000 });
    await browser.execute((o: HTMLElement) => o.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), option);
    await click(`${view}//*[@data-testid="task-${ok.id}"]`);
    const detail = await browser.$(`${view}//*[@data-testid="task-detail"]`);
    await detail.waitForExist({ timeout: 20000 });
    await until("the run's result on the screen", 20000, async () => (await detail.getText()).includes("REMOTE-RESULT-TEXT"));
    // Hủy on the running Task cancels it on the remote host
    await click(`${view}//*[@data-testid="task-${hang.id}"]`);
    await click(`${view}//*[@data-testid="task-detail"]//button[${text("Hủy", "Cancel")}]`);
    await until("the hanging Task to be cancelled on the remote host", 40000, async () => (await get(hang.id)).task.observed === "cancelled");
    expect(await invoke(browser, "task_list", { limit: 50 })).to.deep.equal([]);
  });

  /** Saves a remote host by this name and connects it. */
  const connect = async (name: string, destination: string) => {
    const list = await invoke<{ id: string; name: string }[]>(browser, "remote_host_save", { host: { id: "", name, destination } });
    const { id } = list.find((h) => h.name === name)!;
    await until(`${name} to be connected`, 60000, async () => (await state(id)).state === "connected");
    return id;
  };
  const home = () => click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Trang chủ"]`);

  // AC98, "their processes are gone", for this machine's Task only. The app cannot start a command on a remote host, and a fake run is a thread of
  // its host with no process of its own: of the remote Task this shows that it ends there, not that a process does.
  it("a Task stopped from Trang chủ here leaves no process, and one on a connected host ends there (AC98)", async () => {
    const pidFile = join(tempFolder("stop"), "pid");
    let pid = 0;
    try {
      await open();
      await useVietnamese(browser);
      const id = await connect("Loop", "me@loopback");
      const here = await invoke<{ id: string }>(browser, "task_create", { title: "Stop here", prompt: "do the thing", cwd: homedir() });
      const program = "require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)";
      const command = [process.execPath, "-e", program, pidFile];
      await invoke(browser, "execution_start", { task: here.id, id: "ike390-stop", cols: 80, rows: 24, command, cwd: homedir() });
      pid = await until("the command to say its pid", 40000, () => Number(readFileSync(pidFile, "utf8")));
      expect(alive(pid)).to.equal(true);
      const there = await invoke<{ id: string }>(browser, "task_create", { hostId: id, title: "Stop there", prompt: "[]", cwd: homedir() });
      const script = JSON.stringify([{ event: "started", runtime_session: "s-stop" }, { event: "hang" }]);
      await invoke(browser, "execution_run", { hostId: id, task: there.id, runtime: "fake", prompt: script });
      const get = () => invoke<any>(browser, "task_get", { hostId: id, id: there.id });
      await until("the remote Task to run", 40000, async () => (await get()).task.observed === "running");

      await home();
      const stops = [`task-local-${here.id}`, `task-${id}-${there.id}`].map((key) => `//*[@data-stop="${key}"]`);
      for (const stop of stops) {
        await click(browser, stop);
        await click(browser, '//*[@data-confirm]//button[normalize-space(.)="Hủy Task"]');
        await until("the question to close", 10000, async () => !(await exists(browser, "//*[@data-confirm]")));
      }
      await until("the process this test started to be gone", 30000, () => !alive(pid));
      pid = 0; // the system may give the number to another process
      await until("the remote run to end", 40000, async () => {
        const d = await get();
        return d.task.observed === "cancelled" && d.executions[0].observed === "exited";
      });
      for (const stop of stops) await until("its row to leave", 30000, async () => !(await exists(browser, stop)));
    } finally {
      try {
        if (pid) process.kill(pid, "SIGKILL");
      } catch {
        // gone, as it should be
      }
      removeTempFolders();
    }
  });

  // The cost of one round with several hosts (the spec's note on it). All three reach one data folder: this is what the Desktop's side costs, not
  // what three hosts' own data would. Times are printed and held to no number.
  it("one round of Trang chủ with three connected hosts: the time of each read is printed", async () => {
    await open();
    await useVietnamese(browser);
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push(await connect(`Loop ${n}`, `me@loopback${n}`));
    // the page's calls go out by `fetch` (`__TAURI_INTERNALS__.invoke` cannot be replaced)
    await browser.execute(() => {
      const w = window as any;
      w.__reads = [];
      const fetched = w.fetch.bind(w);
      w.fetch = (input: any, ...rest: any[]) => {
        const url = String(input?.url ?? input);
        if (!/ipc/.test(url)) return fetched(input, ...rest);
        // nothing here may throw: it is the app's own call
        let args = "";
        try {
          const body = rest[0]?.body ?? input?.body;
          args = typeof body === "string" ? body : new TextDecoder().decode(body);
        } catch {
          // a body that is not text: the read is listed as this machine's
        }
        const read = { cmd: decodeURIComponent(url.split("?")[0].split("/").pop() ?? ""), args, ms: null as number | null };
        w.__reads.push(read);
        const at = performance.now();
        return fetched(input, ...rest).finally(() => (read.ms = Math.round(performance.now() - at)));
      };
    });
    await home();

    const READS = /^(task_list|wfrun_list|wfrun_get|gate_list|plan_list|sandbox_get|automatic_get|host_place_list)$/;
    const hostOf = (args: string) => {
      const n = ids.indexOf(/"hostId":"([^"]+)"/.exec(args)?.[1] ?? "");
      return n < 0 ? "local" : `Loop ${n + 1}`;
    };
    // the first of each read of each host: a later round repeats them
    type Read = { cmd: string; args: string; ms: number | null };
    let seen: Read[] = [];
    const round = await until("one answered round of every host", 60000, async () => {
      seen = await browser.execute(() => (window as any).__reads);
      const first = new Map<string, Read>();
      for (const r of seen) if (READS.test(r.cmd) && !first.has(r.cmd + r.args)) first.set(r.cmd + r.args, r);
      const once = [...first.values()];
      const answered = (host: string, cmd: string) => once.some((r) => hostOf(r.args) === host && r.cmd === cmd);
      const all = ["Loop 1", "Loop 2", "Loop 3"].every((host) => answered(host, "task_list") && answered(host, "automatic_get"));
      return all && once.every((r) => r.ms !== null) ? once : null;
    }).catch(async (e: Error) => {
      const connected = await invoke<string[]>(browser, "hosts_connected").catch(() => []);
      const asked = seen.map((r) => `${hostOf(r.args)} ${r.cmd} ${r.ms}`).slice(-60);
      throw new Error(`${e.message}; connected: ${connected.map((h) => hostOf(`"hostId":"${h}"`))}; asked: ${asked.join(", ")}`);
    });
    for (const r of round) console.log(`      ${hostOf(r.args)} ${r.cmd} ${r.ms} ms`);
  });

  it("an unknown host id and a host that is taken off the list answer with a reason, not a hang", async () => {
    await open();
    let said = "";
    try {
      await invoke(browser, "workflow_list", { hostId: "nope" });
    } catch (e) {
      said = String(e);
    }
    expect(said).to.match(/nope/);
    const added = await invoke<{ id: string }[]>(browser, "remote_host_save", { host: { id: "", name: "Gone", destination: "me@loopback" } });
    await invoke(browser, "remote_host_delete", { id: added[0].id });
    expect(await invoke(browser, "remote_hosts")).to.deep.equal([]);
  });
});
