import { expect } from "chai";
import { homedir } from "os";
import { closeApp, events, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";
/**
 * Grants, gates and plans seen from the real app (Phase 3, docs/p3-orchestrator-spec.md): the host runs Executions through the `fake` adapter
 * of the debug build, which does what its prompt says, so no Claude is needed. A plan is proposed by a script that answers with a plan, and
 * each step of the plan is a script too. There is no screen for any of this yet: the page is the webview's own IPC, as in `runtime.spec.ts`.
 */
describe("ikeTerm delegation in the real app", function () {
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

  const OK = [
    { event: "started", runtime_session: "s-ok" },
    { event: "finished", outcome: "succeeded", result: "done" },
  ];
  const FAIL = [{ event: "started" }, { event: "finished", outcome: "failed", reason: "step broke" }];
  const HANG = [{ event: "started", runtime_session: "s-hang" }, { event: "hang" }];
  const script = (steps: unknown[]) => JSON.stringify(steps);

  const get = (id: string) => invoke(browser, "task_get", { id });
  const planOf = (id: string) => invoke(browser, "plan_get", { id });
  const makeTask = (title: string, prompt: string, grant?: object) => invoke(browser, "task_create", { title, prompt, cwd: homedir(), grant });

  /** The pushes the page hears, whole: the plan and the gate come with them. */
  const watchEvents = () =>
    browser.execute(() => {
      const w = window as any;
      w.__pushed = [];
      const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: unknown }) => w.__pushed.push(e.payload));
      w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "task-event", target: { kind: "Any" }, handler });
    });
  const pushed = (): Promise<{ kind: string; gate?: any; plan?: any }[]> => browser.execute(() => (window as any).__pushed ?? []);

  /** A Task whose proposal run answers with a plan of these steps `[key, script, dependsOn]`, proposed through the link. */
  const propose = async (title: string, steps: [string, unknown[], string[]][]) => {
    const plan = { steps: steps.map(([key, s, dependsOn]) => ({ key, title: `Do ${key}`, prompt: script(s), dependsOn, gate: false })) };
    const root = await makeTask(title, script([{ event: "finished", outcome: "succeeded", result: JSON.stringify(plan) }]));
    await invoke(browser, "plan_propose", { task: root.id, runtime: "fake" });
    const proposed = await until("the plan to be proposed", 40000, async () => (await invoke(browser, "plan_list", { task: root.id }))[0]);
    return { root, plan: proposed };
  };
  const approve = (id: string, extra: object = {}) => invoke(browser, "plan_decide", { id, approve: true, runtime: "fake", ...extra });

  it("a Task with a grant and a before_run gate is held until the Desktop decides the gate", async () => {
    await open();
    expect((await invoke(browser, "host_status")).delegation, "the host lists the cap delegation").to.equal(true);
    await watchEvents();
    const grant = { deny: ["Bash"], gates: ["before_run"] };
    const task = await makeTask("Held", script(OK), grant);
    expect((await get(task.id)).task.grant).to.deep.include({ deny: ["Bash"], gates: ["before_run"] });
    const refused = await invoke(browser, "execution_run", { task: task.id, runtime: "fake" }).catch((e: Error) => String(e));
    expect(refused).to.include("gate");
    expect((await get(task.id)).executions, "a refused run made no Execution").to.have.length(0);
    const gates = await invoke(browser, "gate_list", { task: task.id });
    expect(gates.map((g: any) => [g.kind, g.state])).to.deep.equal([["before_run", "pending"]]);
    const decided = await invoke(browser, "gate_decide", { id: gates[0].id, approve: true });
    expect([decided.state, decided.decidedBy]).to.deep.equal(["approved", "desktop"]);
    await invoke(browser, "execution_run", { task: task.id, runtime: "fake" });
    await until("the Task to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    // a run over the grant is refused with the reason (the grant's folders: a folder it does not give)
    const over = await invoke(browser, "execution_run", { task: task.id, runtime: "fake", cwd: homedir() + "-elsewhere" }).catch((e: Error) => String(e));
    expect(over).to.include("grant");
    await until("the gate events", 10000, async () => (await pushed()).some((e) => e.kind === "gate.decided"));
    const heard = (await pushed()).filter((e) => e.kind.startsWith("gate."));
    expect(heard.map((e) => [e.kind, e.gate.state])).to.deep.equal([
      ["gate.created", "pending"],
      ["gate.decided", "approved"],
    ]);
    // the log has the gate's id and states, and no note of the user's
    expect(events().map((x) => x.type)).to.include.members(["gate.created", "gate.decided"]);
  });

  it("a plan an agent proposed is approved from the page and runs to the end, its steps as Tasks, its changes pushed", async () => {
    await open();
    await watchEvents();
    const { root, plan } = await propose("Ship it", [
      ["a", OK, []],
      ["b", OK, ["a"]],
      ["c", OK, ["a"]],
    ]);
    expect([plan.state, plan.taskId, plan.steps ?? []]).to.deep.equal(["proposed", root.id, []]);
    const full = await planOf(plan.id);
    expect(full.steps.map((s: any) => [s.key, s.state, s.dependsOn])).to.deep.equal([
      ["a", "pending", []],
      ["b", "pending", ["a"]],
      ["c", "pending", ["a"]],
    ]);
    // the steps run on the local host only
    const remote = await approve(plan.id, { placement: { host: "build-box" } }).catch((e: Error) => String(e));
    expect(remote).to.include("local");
    expect((await planOf(plan.id)).state).to.equal("proposed");
    const approved = await approve(plan.id, { maxParallel: 2, placement: { host: "local" } });
    expect([approved.state, approved.decidedBy]).to.deep.equal(["approved", "desktop"]);
    await until("the plan to be done", 60000, async () => (await planOf(plan.id)).state === "done");
    const done = await planOf(plan.id);
    expect(done.steps.map((s: any) => s.state)).to.deep.equal(["succeeded", "succeeded", "succeeded"]);
    // each step is a Task that says which step it is for, and the list tells them apart
    const tasks = await invoke(browser, "task_list", { limit: 50 });
    const mine = tasks.filter((t: any) => t.plan?.plan === plan.id);
    expect(mine.map((t: any) => t.plan.step).sort()).to.deep.equal(["a", "b", "c"]);
    expect(mine.every((t: any) => t.observed === "succeeded")).to.equal(true);
    // b and c waited for a
    const ran = async (key: string) => (await get(done.steps.find((s: any) => s.key === key).task)).executions[0];
    const a = await ran("a");
    for (const key of ["b", "c"]) expect((await ran(key)).startedAt >= a.endedAt, `${key} started after a ended`).to.equal(true);
    await until("the plan events", 10000, async () => (await pushed()).some((e) => e.kind === "plan.done"));
    const heard = (await pushed()).filter((e) => e.kind.startsWith("plan."));
    expect(heard.map((e) => e.kind)).to.include.members(["plan.proposed", "plan.approved", "plan.step", "plan.done"]);
    expect(
      heard.every((e) => e.plan && e.plan.steps === undefined),
      "a push carries the plan without its steps",
    ).to.equal(true);
    // the log has ids, states and step keys, and none of the steps' prompts or the agent's titles
    const logged = JSON.stringify(events());
    expect(logged).to.include("plan.done");
    expect(logged).to.not.include("s-ok");
    expect(logged).to.not.include("Do a");
  });

  it("a step that fails fails the plan and skips what depends on it, and a plan that runs can be cancelled", async () => {
    await open();
    const bad = await propose("Breaks", [
      ["a", FAIL, []],
      ["b", OK, ["a"]],
    ]);
    await approve(bad.plan.id, { maxParallel: 1 });
    await until("the plan to fail", 60000, async () => (await planOf(bad.plan.id)).state === "failed");
    const failed = await planOf(bad.plan.id);
    expect(failed.steps.map((s: any) => [s.key, s.state])).to.deep.equal([
      ["a", "failed"],
      ["b", "skipped"],
    ]);
    expect(failed.steps[1].task, "a step that never started has no Task").to.equal(undefined);
    expect((await get(failed.steps[0].task)).task.observed).to.equal("failed");

    const hung = await propose("Hangs", [
      ["a", HANG, []],
      ["b", OK, ["a"]],
    ]);
    await approve(hung.plan.id);
    await until("a to run", 40000, async () => (await planOf(hung.plan.id)).steps[0].state === "running");
    const aTask = (await planOf(hung.plan.id)).steps[0].task;
    const cancelled = await invoke(browser, "plan_cancel", { id: hung.plan.id });
    expect(cancelled.state).to.equal("cancelled");
    await until("the run to end", 40000, async () => (await get(aTask)).executions[0].observed === "exited");
    expect((await get(aTask)).executions[0].outcome).to.equal("cancelled");
    expect(await invoke(browser, "plan_cancel", { id: hung.plan.id }).catch((e: Error) => String(e))).to.include("ended");
  });

  it("a host that died mid-plan: the next host fails the plan and does not go on by itself", async () => {
    await open();
    const { plan } = await propose("Cut off", [
      ["a", HANG, []],
      ["b", OK, ["a"]],
    ]);
    await approve(plan.id);
    await until("a to run", 40000, async () => (await planOf(plan.id)).steps[0].state === "running");
    const aTask = (await planOf(plan.id)).steps[0].task;
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    // the banner recovers the host by itself (IKE-173)
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect(hostInfo()?.pid).to.not.equal(old);
    await until("the plan to fail", 30000, async () => (await planOf(plan.id)).state === "failed");
    const after = await planOf(plan.id);
    expect(after.steps.map((s: any) => [s.state, s.note])).to.deep.equal([
      ["failed", "the host restarted"],
      ["skipped", "the host restarted"],
    ]);
    expect((await get(aTask)).executions[0].observed).to.equal("lost");
    expect((await get(aTask)).task.observed).to.equal("failed");
    // it does not go on by itself: step b has no Task
    await new Promise((r) => setTimeout(r, 1500));
    expect((await planOf(plan.id)).steps[1].task).to.equal(undefined);
  });
});
