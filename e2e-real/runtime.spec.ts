import { expect } from "chai";
import { homedir } from "os";
import { alive, button, clickAndQuit, closeApp, events, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";

/**
 * Runs of a runtime seen from the real app (Phase 2, docs/p2-runtime-adapter-spec.md): the host runs Executions through the `fake` adapter
 * of the debug build, which does what its prompt says, so no Claude is needed. `interactive` (a real `claude` with real hooks) is not here:
 * the fake adapter runs no terminal, and that path is checked by hand in the QA round.
 */
describe("ikeTerm runs of a runtime in the real app", function () {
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
  const makeTask = (title: string) => invoke(browser, "task_create", { title, prompt: "[]", cwd: homedir() });
  /** A run of the `fake` runtime: the script is the prompt of the run. */
  const run = (task: string, script: unknown[]) => invoke(browser, "execution_run", { task, runtime: "fake", prompt: JSON.stringify(script) });
  const get = (id: string) => invoke(browser, "task_get", { id });
  const last = async (task: string) => (await get(task)).executions.at(-1);
  const HANG = [{ event: "started", runtime_session: "s-hang" }, { event: "hang" }];

  const watchEvents = () =>
    browser.execute(() => {
      const w = window as any;
      w.__taskKinds = [];
      const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: { kind: string } }) => w.__taskKinds.push(e.payload.kind));
      w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "task-event", target: { kind: "Any" }, handler });
    });
  const kinds = (): Promise<string[]> => browser.execute(() => (window as any).__taskKinds ?? []);

  it("the host lists its runtimes, and a headless run goes through its phases to the end with what it cost and said", async () => {
    await open();
    const runtimes: string[] = await invoke(browser, "runtime_list");
    expect(runtimes).to.include.members(["claude", "fake"]);
    await watchEvents();
    const task = await makeTask("Headless");
    const started = await run(task.id, [
      { event: "started", runtime_session: "s-1", version: "9.9" },
      { after_ms: 300, event: "state", to: "waiting" },
      { event: "usage", cost_usd: 0.25, turns: 3 },
      { event: "tool_denied", tool: "Bash" },
      { event: "limit", kind: "session", resets_at: "3:45pm" },
      { after_ms: 300, event: "finished", outcome: "succeeded", result: "RESULT-TEXT-FOR-THE-PAGE" },
    ]);
    expect([started.runtime, started.mode, started.attempt]).to.deep.equal(["fake", "headless", 1]);
    await until("the Task to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    const e = await last(task.id);
    expect([e.observed, e.outcome, e.runtimeSession, e.costUsd, e.turns, e.denied, e.limitKind, e.limitResetsAt, e.result, e.runPhase ?? null]).to.deep.equal([
      "exited",
      "succeeded",
      "s-1",
      0.25,
      3,
      ["Bash"],
      "session",
      "3:45pm",
      "RESULT-TEXT-FOR-THE-PAGE",
      null,
    ]);
    await until("the events", 10000, async () => (await kinds()).includes("execution.exited"));
    expect(await kinds()).to.include.members([
      "execution.started",
      "execution.running",
      "execution.state",
      "execution.usage",
      "execution.tool_denied",
      "execution.limit",
      "execution.exited",
    ]);
    // the log has the phases and the numbers, and neither the result nor the script
    const types = events().map((x) => x.type);
    expect(types).to.include.members(["execution.state", "execution.usage", "execution.exited"]);
    expect(JSON.stringify(events())).to.not.include("RESULT-TEXT-FOR-THE-PAGE");
    // a second run that fails says why, and the Task follows; a refused script is a failed run with its reason
    await run(task.id, [{ event: "finished", outcome: "failed", reason: "it broke" }]);
    await until("the Task to fail", 40000, async () => (await get(task.id)).task.observed === "failed");
    expect(await last(task.id)).to.include({ outcome: "failed", failure: "it broke", attempt: 2 });
    let refused = "";
    try {
      await invoke(browser, "execution_run", { task: task.id, runtime: "fake", prompt: "this is not a script" });
    } catch (err) {
      refused = String(err);
    }
    expect(refused).to.include("script");
    expect(await invoke(browser, "execution_run", { task: task.id, runtime: "nothing" }).catch((err: Error) => err.message)).to.include("nothing");
  });

  it("a run that hangs is cancelled and ends cancelled, once", async () => {
    await open();
    const task = await makeTask("Hang");
    await run(task.id, HANG);
    await until("the run to be going", 30000, async () => (await last(task.id)).observed === "running");
    expect(
      await invoke(browser, "execution_run", { task: task.id, runtime: "fake", prompt: "[]" }).catch((err: Error) => err.message),
      "one run at a time",
    ).to.include("already running");
    await invoke(browser, "execution_cancel", { id: (await last(task.id)).id });
    await until("the run to end", 30000, async () => (await last(task.id)).observed === "exited");
    expect(await last(task.id)).to.include({ outcome: "cancelled" });
    expect(events().filter((x) => x.type === "execution.exited").length).to.equal(1);
  });

  it("a run that hangs when the app closes with the terminals kept is still going when the app opens again, and can be cancelled", async () => {
    await open();
    const task = await makeTask("Kept");
    await run(task.id, HANG);
    await until("the run to be going", 30000, async () => (await last(task.id)).observed === "running");
    const host = (await running(browser)).host;
    await invoke(browser, "quit_request");
    await (await browser.$('//*[@role="dialog"]')).waitForDisplayed({ timeout: 10000 });
    await clickAndQuit(browser, button("Giữ chạy nền", "Keep running"));
    await closeApp(browser);
    expect(alive(host), "the host outlives the app, because a run keeps it busy").to.equal(true);

    await open();
    expect(hostInfo()?.pid).to.equal(host);
    expect(await last(task.id)).to.include({ observed: "running", runPhase: "running" });
    await invoke(browser, "execution_cancel", { id: (await last(task.id)).id });
    await until("the run to end", 30000, async () => (await last(task.id)).observed === "exited");
    expect(await last(task.id)).to.include({ outcome: "cancelled" });
  });

  it("a host that died leaves a run lost and the Task failed, and the Task runs again on the new host", async () => {
    await open();
    const task = await makeTask("Cut off");
    await run(task.id, HANG);
    await until("the run to be going", 30000, async () => (await last(task.id)).observed === "running");
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    // the banner recovers the host by itself (IKE-173)
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect((await running(browser)).host).to.not.equal(old);
    await until("the run to be lost", 20000, async () => (await last(task.id)).observed === "lost");
    expect((await get(task.id)).task.observed).to.equal("failed");
    await run(task.id, [{ event: "finished", outcome: "succeeded", result: "again" }]);
    await until("the second run to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    expect((await get(task.id)).executions.map((x: any) => [x.attempt, x.observed])).to.deep.equal([
      [1, "lost"],
      [2, "exited"],
    ]);
  });
});
