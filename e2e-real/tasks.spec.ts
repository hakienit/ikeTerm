import { expect } from "chai";
import { homedir } from "os";
import { alive, button, closeApp, events, hostInfo, invoke, openApp, reset, running, until } from "./session.ts";

/** Tasks and Executions seen from the real app (Phase 1): run to the end, outlive the app, and be marked lost when the host dies. */
describe("ikeTerm Tasks in the real app", function () {
  this.timeout(180000);
  let browser: any;

  beforeEach(async () => {
    browser = null;
    await reset();
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
  });

  const quick = (code: number) => (process.platform === "win32" ? ["cmd", "/c", `exit ${code}`] : ["sh", "-c", `exit ${code}`]);
  const long = () => (process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 300"] : ["sh", "-c", "sleep 300"]);

  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  const makeTask = (title: string) => invoke(browser, "task_create", { title, prompt: "do the thing", cwd: homedir() });
  const run = (task: string, session: string, command: string[]) =>
    invoke(browser, "execution_start", { task, id: session, cols: 80, rows: 24, command, cwd: homedir() });
  const get = (id: string) => invoke(browser, "task_get", { id });
  // a script click: the dialog zooms in, and a click by position may land while its buttons still move
  const click = async (xpath: string) => browser.execute((b: HTMLElement) => b.click(), await browser.$(xpath));

  /** Collects the `task-event`s the page is sent, as `kind` words, in `window.__taskKinds`. */
  const watchEvents = () =>
    browser.execute(() => {
      const w = window as any;
      w.__taskKinds = [];
      const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: { kind: string } }) => w.__taskKinds.push(e.payload.kind));
      w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "task-event", target: { kind: "Any" }, handler });
    });
  const kinds = (): Promise<string[]> => browser.execute(() => (window as any).__taskKinds ?? []);

  it("a Task runs on a host session until it exits, and the page hears each change", async () => {
    await open();
    expect((await invoke(browser, "host_status")).tasks, "the host lists Tasks").to.equal(true);
    await watchEvents();
    const task = await makeTask("Exit 0");
    const e1 = await run(task.id, "tk-run-1", quick(0));
    expect(e1.attempt).to.equal(1);
    await until("the Task to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    expect((await get(task.id)).executions.map((e: any) => [e.attempt, e.observed, e.exitCode])).to.deep.equal([[1, "exited", 0]]);
    // run again with another exit code: a second attempt, and the Task follows it
    const e2 = await run(task.id, "tk-run-2", quick(3));
    expect(e2.attempt).to.equal(2);
    await until("the Task to fail", 40000, async () => (await get(task.id)).task.observed === "failed");
    await until("the events", 10000, async () => (await kinds()).filter((k) => k === "execution.exited").length === 2);
    expect(await kinds()).to.include.members(["task.created", "execution.started", "execution.running", "execution.exited", "task.updated"]);
    // the log has them, and not the prompt
    const types = events().map((e) => e.type);
    expect(types).to.include.members(["task.created", "execution.started", "execution.exited"]);
    expect(JSON.stringify(events())).to.not.include("do the thing");
  });

  it("a Task that runs when the app closes with the terminals kept is still running when the app opens again", async () => {
    await open();
    const task = await makeTask("Long");
    await run(task.id, "tk-long", long());
    await until("the run to be running", 30000, async () => (await get(task.id)).task.observed === "running");
    const host = (await running(browser)).host;
    await invoke(browser, "quit_request");
    await (await browser.$('//*[@role="dialog"]')).waitForDisplayed({ timeout: 10000 });
    // the app quits as the click lands, so the driver may answer "invalid session"
    await click(button("Giữ chạy nền", "Keep running")).catch(() => {});
    await closeApp(browser);
    expect(alive(host), "the host outlives the app").to.equal(true);

    await open();
    const again = await get(task.id);
    expect(again.task.observed).to.equal("running");
    expect(again.executions.map((e: any) => [e.session, e.observed])).to.deep.equal([["tk-long", "running"]]);
    expect(hostInfo()?.pid).to.equal(host);
    // and it can still be cancelled: the Task is cancelled at once, the run ends when its session does
    await invoke(browser, "task_cancel", { id: task.id });
    await until("the run to end", 30000, async () => (await get(task.id)).executions[0].observed === "exited");
    expect((await get(task.id)).task.observed).to.equal("cancelled");
  });

  it("a host that died leaves its run lost and the Task failed, and the Task runs again on the new host", async () => {
    await open();
    const task = await makeTask("Cut off");
    await run(task.id, "tk-cut", long());
    await until("the run to be running", 30000, async () => (await get(task.id)).task.observed === "running");
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    await (await banner.$("button")).click();
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect((await running(browser)).host).to.not.equal(old);
    await until("the run to be lost", 20000, async () => (await get(task.id)).executions[0].observed === "lost");
    expect((await get(task.id)).task.observed).to.equal("failed");
    expect(events().some((e) => e.type === "execution.lost")).to.equal(true);
    await run(task.id, "tk-cut-2", quick(0));
    await until("the second run to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    expect((await get(task.id)).executions.map((e: any) => [e.attempt, e.observed])).to.deep.equal([
      [1, "lost"],
      [2, "exited"],
    ]);
  });
});
