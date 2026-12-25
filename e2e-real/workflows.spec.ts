import { expect } from "chai";
import { homedir } from "os";
import { closeApp, events, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";
import { ipcSeen, useVietnamese, watchIpc } from "./v2.ts";

/**
 * Workflows seen from the real app (Phase 4, docs/p4-workflow-spec.md): the host runs a workflow's stages and steps through the `fake`
 * adapter of the debug build, which does what the step's task says, so no Claude is needed. The script of a step is the task of the workflow
 * step (written between marks in the prompt); the script of a fixer is the task of the run. Commands go through the webview's own IPC, as in
 * `delegation.spec.ts`, and the second scenario also clicks the Quy trinh screen.
 */
describe("ikeTerm workflows in the real app", function () {
  this.timeout(240000);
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

  const script = (steps: unknown[]) => JSON.stringify(steps);
  /** A step that goes through and answers like the schema wants. */
  const answer = (summary: string, findings: object[] = [], trace: object = {}) => JSON.stringify({ summary, findings, trace });
  const done = (a: string) =>
    script([
      { event: "started", runtime_session: "s-wf" },
      { event: "finished", outcome: "succeeded", result: a },
    ]);
  const OK = (summary = "all fine", trace: object = {}) => done(answer(summary, [], trace));
  const BLOCKED = done(answer("looked", [{ severity: "blocker", text: "SECRET-FINDING it does not build" }]));
  const HANG = script([{ event: "started", runtime_session: "s-hang" }, { event: "hang" }]);
  const FAIL = script([{ event: "started" }, { event: "finished", outcome: "failed", reason: "step broke" }]);

  const role = (id: string, name: string) => ({ id, name, instruction: `You are ${name}.` });
  const step = (id: string, roleId: string, task: string) => ({ id, role: roleId, task });
  const stage = (id: string, steps: object[], more: object = {}) => ({
    id,
    name: `Stage ${id}`,
    arrangement: "sequence",
    mode: "auto",
    steps,
    fixLoop: null,
    gate: "",
    ...more,
  });
  const workflow = (id: string, stages: object[]) => ({ id, name: `Flow ${id}`, description: "", stages });
  const give = (...workflows: object[]) => invoke(browser, "framework_import", { import: { roles: [role("dev", "Dev"), role("qa", "QA")], workflows } });
  const start = (workflowId: string, task = "Ship the login fix", more: object = {}) =>
    invoke(browser, "wfrun_start", { start: { workflow: workflowId, task, cwd: homedir(), runtime: "fake", ...more } });
  const runOf = (id: string) => invoke(browser, "wfrun_get", { id });
  const get = (id: string) => invoke(browser, "task_get", { id });
  const ended = (id: string, state: string) => until(`the run to be ${state}`, 60000, async () => (await runOf(id)).state === state);

  /** The pushes the page hears, whole. */
  const watchEvents = () =>
    browser.execute(() => {
      const w = window as any;
      w.__pushed = [];
      const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: unknown }) => w.__pushed.push(e.payload));
      w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "task-event", target: { kind: "Any" }, handler });
    });
  const pushed = (): Promise<{ kind: string; run?: any }[]> => browser.execute(() => (window as any).__pushed ?? []);

  /** Clicks with the page's own `click`: the embedded macOS driver does not take every native click. */
  const click = async (xpath: string) => {
    const el = await browser.$(xpath);
    await el.waitForExist({ timeout: 20000 });
    await browser.execute((b: HTMLElement) => b.click(), el);
  };
  const text = (s: string, en: string) => `normalize-space(.)="${s}" or normalize-space(.)="${en}"`;

  it("a workflow is handed to the host, runs its stages in order and its steps in sequence or in parallel, and the page hears each change", async () => {
    await open();
    expect((await invoke(browser, "host_status")).workflows, "the host lists the cap workflows").to.equal(true);
    await watchEvents();
    const flow = workflow("flow-a", [
      stage("plan", [step("a", "dev", OK("SECRET-SUMMARY-A", { branch: "ike-1" })), step("b", "qa", OK("SECRET-SUMMARY-B", { commit: "c0ffee" }))]),
      stage("build", [step("c", "dev", OK()), step("d", "qa", OK())], { arrangement: "parallel" }),
    ]);
    expect(await give(flow)).to.deep.equal({ roles: 2, workflows: 1 });
    expect((await invoke(browser, "workflow_list")).map((w: any) => [w.id, w.stages, w.steps])).to.deep.equal([["flow-a", 2, 4]]);
    const run = await start("flow-a", "Ship the login fix", { ticket: "IKE-9", agents: { dev: "hba-dev" } });
    expect([run.state, run.name, run.ticket, run.decidedBy]).to.deep.equal(["running", "Flow flow-a", "IKE-9", "desktop"]);
    await ended(run.id, "done");
    const got = await runOf(run.id);
    expect(got.stages.map((s: any) => [s.id, s.state, s.round, s.manual])).to.deep.equal([
      ["plan", "succeeded", 0, false],
      ["build", "succeeded", 0, false],
    ]);
    expect(got.stages.flatMap((s: any) => s.steps.map((p: any) => p.state))).to.deep.equal(Array(4).fill("succeeded"));
    // what the steps found is merged, a later value over an earlier one
    expect(got.trace).to.deep.include({ branch: "ike-1", commit: "c0ffee" });
    // a list leaves the stages out; each step is a Task made for the run, and a step of a sequence waited for the one before it
    expect((await invoke(browser, "wfrun_list", {})).map((r: any) => [r.id, r.stages.length])).to.deep.equal([[run.id, 0]]);
    const tasks = (await invoke(browser, "task_list", { limit: 50 })).filter((t: any) => t.run?.run === run.id);
    expect(tasks.map((t: any) => `${t.run.stage}/${t.run.step}`).sort()).to.deep.equal(["build/c", "build/d", "plan/a", "plan/b"]);
    const ran = async (stageId: string, stepId: string) =>
      (await get(got.stages.find((s: any) => s.id === stageId).steps.find((p: any) => p.id === stepId).task)).executions[0];
    const [a, b] = [await ran("plan", "a"), await ran("plan", "b")];
    expect(a.endedAt <= b.startedAt, `b started after a ended (${a.endedAt} / ${b.startedAt})`).to.equal(true);
    // the page heard the run begin, each step, and the end; what it hears has no stages, and the Task in it has no prompt
    await until("the end to be heard", 10000, async () => (await pushed()).some((e) => e.kind === "wfrun.done"));
    const heard = (await pushed()).filter((e) => e.kind.startsWith("wfrun."));
    expect(heard.map((e) => e.kind)).to.include.members(["wfrun.started", "wfrun.step", "wfrun.done"]);
    expect(heard.every((e) => e.run.stages.length === 0 && e.run.id === run.id)).to.equal(true);
    // the host log has ids and states, and neither what the steps answered nor the words of the run
    const logged = JSON.stringify(events());
    expect(logged).to.include("wfrun.done");
    expect(logged).to.not.include("SECRET-SUMMARY");
    expect(logged).to.not.include("ike-1");
    expect(logged).to.not.include("c0ffee");
  });

  it("a stage that cannot be fixed fails the run and its earlier rounds open their records (IKE-389); a gate and a manual stage wait for the user, who answers them", async () => {
    await open();
    const fixing = workflow("flow-fix", [
      stage("check", [step("t", "qa", BLOCKED)], { fixLoop: { fixer: "dev", max: 2 } }),
      stage("after", [step("z", "dev", OK())]),
    ]);
    const waiting = workflow("flow-wait", [
      stage("one", [step("a", "dev", OK())], { gate: "Go on?" }),
      stage("hand", [step("m", "qa", "by hand")], { mode: "manual" }),
      stage("last", [step("z", "dev", OK("finished", { mr: "!7" }))]),
    ]);
    await give(fixing, waiting);

    // the fixer works from the task of the run; the steps run again after each fix; blockers left after the last round end the run
    const fix = await start("flow-fix", OK("fixed"));
    await ended(fix.id, "failed");
    const left = await runOf(fix.id);
    expect(left.stages.map((s: any) => [s.state, s.round])).to.deep.equal([
      ["defects_left", 2],
      ["skipped", 0],
    ]);
    expect(left.stages[0].note).to.include("2 rounds");
    const mine = (await invoke(browser, "task_list", { limit: 50 })).filter((t: any) => t.run?.run === fix.id);
    expect(
      mine
        .filter((t: any) => t.run.step === ".fix")
        .map((t: any) => [t.run.round, t.observed])
        .sort(),
    ).to.deep.equal([
      [0, "succeeded"],
      [1, "succeeded"],
    ]);
    expect(
      mine
        .filter((t: any) => t.run.step === "t")
        .map((t: any) => t.run.round)
        .sort(),
    ).to.deep.equal([0, 1, 2]);
    expect(left.stages[1].steps[0].task, "a step that never started has no Task").to.equal(undefined);

    // a stage that is not manual cannot be marked done by hand
    const wait = await start("flow-wait");
    const refused = await invoke(browser, "wfrun_stage_done", { id: wait.id, stage: "one", ok: true }).catch((e: Error) => String(e));
    expect(refused).to.include("not a manual stage");
    const gate = await until("the stage gate", 40000, async () =>
      (await invoke(browser, "gate_list", { task: wait.taskId })).find((g: any) => g.kind === "stage"),
    );
    expect([gate.state, gate.run, gate.stage, gate.label]).to.deep.equal(["pending", wait.id, "one", "Go on?"]);
    expect((await runOf(wait.id)).stages[1].state, "the stage after the gate waits").to.equal("pending");

    // the screen: Agents, Quy trinh, the run, then Duyet on the gate and Da xong on the manual stage
    await click('//*[@role="group" and (@aria-label="Chế độ xem" or @aria-label="View")]//button[contains(., "Agents")]');
    await click(`//button[${text("Quy trình", "Workflows")}]`);
    await click(`//*[@data-testid="run-${wait.id}"]`);
    await click(`//*[@data-testid="run-stage-one"]//button[${text("Duyệt", "Approve")}]`);
    await until("the gate to be approved by the Desktop", 30000, async () => {
      const g = (await invoke(browser, "gate_list", { task: wait.taskId })).find((x: any) => x.kind === "stage");
      return g.state === "approved" && g.decidedBy === "desktop";
    });
    const hand = await until("the manual stage to wait", 30000, async () => (await runOf(wait.id)).stages[1].state === "running");
    expect(hand).to.equal(true);
    await click(`//*[@data-testid="run-stage-hand"]//button[${text("Đã xong", "Done")}]`);
    await ended(wait.id, "done");
    const after = await runOf(wait.id);
    expect(after.stages.map((s: any) => s.state)).to.deep.equal(["succeeded", "succeeded", "succeeded"]);
    expect(after.stages[1].steps[0].note).to.equal("done by hand");
    expect(after.stages[1].steps[0].task, "a manual stage makes no Task").to.equal(undefined);
    expect(after.trace.mr).to.equal("!7");

    // IKE-389: in the run that failed above, each Task of an earlier round and of the fixer opens its own record. The scripts are the same in every
    // round, so the run asked of the host is what tells them apart. Not shown here: the working fixer's row outside the fold (no run is mid-fix).
    const earlier = mine.filter((t: any) => t.run.step === ".fix" || t.run.round < 2);
    expect(earlier.length, "two steps and two fixers").to.equal(4);
    await click(`//*[@data-testid="run-${fix.id}"]`);
    await click(`//*[@data-testid="run-stage-check"]//*[@data-loop-fold]`);
    await watchIpc(browser);
    const asked = async () => (await ipcSeen(browser)).filter((c) => c.cmd === "host_transcript_get").map((c) => JSON.parse(c.body).execution as string);
    const own: string[] = [];
    const record = '//*[@data-testid="run-record"]';
    for (const t of earlier) {
      own.push((await get(t.id)).executions[0].id);
      await click(`//*[@data-testid="run-record-${t.id}"]`);
      // a runner with no key store to read keeps no record: the dialog then says why, and still asked for this run
      await until(
        `the record of ${t.run.step}, round ${t.run.round}`,
        20000,
        async () =>
          (await asked()).includes(own.at(-1)!) &&
          (await browser.$(`${record}//*[@data-testid="run-record-row" or @data-testid="run-record-none"]`).isExisting()),
      );
      await click(`${record}//button[${text("Đóng", "Close")}]`);
      await until("the dialog to close", 10000, async () => !(await browser.$(record).isExisting()));
    }
    expect([...new Set(await asked())], "each asked for its own run, and for no other").to.deep.equal(own);
  });

  it("a run that is cancelled, a step that fails and an answer that does not fit each end the run, and later stages do not start", async () => {
    await open();
    await give(
      workflow("flow-hang", [stage("s1", [step("a", "dev", HANG)]), stage("s2", [step("b", "dev", OK())])]),
      workflow("flow-fail", [stage("s1", [step("a", "dev", FAIL)]), stage("s2", [step("b", "dev", OK())])]),
      workflow("flow-bad", [stage("s1", [step("a", "dev", done("SECRET-PLAIN-TEXT not an answer"))]), stage("s2", [step("b", "dev", OK())])]),
    );
    const hung = await start("flow-hang");
    await until("a to run", 40000, async () => (await runOf(hung.id)).stages[0].steps[0].state === "running");
    const aTask = (await runOf(hung.id)).stages[0].steps[0].task;
    const cancelled = await invoke(browser, "wfrun_cancel", { id: hung.id });
    expect([cancelled.state, cancelled.stages.map((s: any) => s.state)]).to.deep.equal(["cancelled", ["cancelled", "cancelled"]]);
    await until("the step's run to end", 40000, async () => (await get(aTask)).executions[0].observed === "exited");
    expect((await get(aTask)).executions[0].outcome).to.equal("cancelled");
    expect(await invoke(browser, "wfrun_cancel", { id: hung.id }).catch((e: Error) => String(e))).to.include("ended");

    const failed = await start("flow-fail");
    await ended(failed.id, "failed");
    const f = await runOf(failed.id);
    expect(f.stages.map((s: any) => [s.state, s.steps[0].state])).to.deep.equal([
      ["failed", "failed"],
      ["skipped", "skipped"],
    ]);
    expect((await get(f.stages[0].steps[0].task)).task.observed).to.equal("failed");
    expect(f.stages[1].steps[0].task, "a step that never started has no Task").to.equal(undefined);

    const bad = await start("flow-bad");
    await ended(bad.id, "failed");
    const b = await runOf(bad.id);
    expect(b.stages[0].steps[0].state).to.equal("failed");
    expect(b.stages[0].steps[0].note, "why it failed, without quoting the answer").to.be.a("string").and.not.include("SECRET-PLAIN-TEXT");
    expect(JSON.stringify(events())).to.not.include("SECRET-PLAIN-TEXT");
  });

  it("a host that died mid-run: the next host fails the run and does not go on by itself", async () => {
    await open();
    await give(workflow("flow-cut", [stage("s1", [step("a", "dev", HANG)]), stage("s2", [step("b", "dev", OK())])]));
    const run = await start("flow-cut");
    await until("a to run", 40000, async () => (await runOf(run.id)).stages[0].steps[0].state === "running");
    const aTask = (await runOf(run.id)).stages[0].steps[0].task;
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    // the banner recovers the host by itself (IKE-173)
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect(hostInfo()?.pid).to.not.equal(old);
    await ended(run.id, "failed");
    const after = await runOf(run.id);
    expect(after.stages.map((s: any) => [s.state, s.steps[0].state, s.steps[0].note])).to.deep.equal([
      ["failed", "failed", "the host restarted"],
      ["skipped", "skipped", "the host restarted"],
    ]);
    expect((await get(aTask)).executions[0].observed).to.equal("lost");
    expect((await get(aTask)).task.observed).to.equal("failed");
    // the run and the workflow are still there on the new host, and the run does not go on: step b has no Task
    expect((await invoke(browser, "workflow_list")).map((w: any) => w.id)).to.deep.equal(["flow-cut"]);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await runOf(run.id)).stages[1].steps[0].task).to.equal(undefined);
    expect(await invoke(browser, "wfrun_stage_done", { id: run.id, stage: "s1", ok: true }).catch((e: Error) => String(e))).to.be.a("string");
  });

  // AC35. Trang chủ reads every 10 s and nothing pushes a gate to it, so the worst case is one whole wait plus the read itself. The deadline gives
  // the read and the draw 5 s on a slow runner: this does not prove a strict 10 s, the printed time is what to read for that.
  it("a gate that opens shows under Cần bạn of Trang chủ by itself, and the time it took is printed (AC35)", async () => {
    await open();
    await useVietnamese(browser);
    await give(workflow("flow-gate", [stage("one", [step("x", "dev", OK())], { gate: "Go on?" })]));
    await click(`//*[@role="group" and @aria-label="Chế độ xem"]//button[normalize-space(.)="Trang chủ"]`);
    const run = await start("flow-gate");
    await until("the gate on the host", 40000, async () =>
      (await invoke(browser, "gate_list", { task: run.taskId })).find((g: any) => g.kind === "stage" && g.state === "pending"),
    );
    const opened = Date.now();
    // a stage gate is not a row of its own: it is the run's row, and only under "Cần bạn" (while the run goes, the same row is under another part)
    const row = `//*[@data-testid="home-need"]//*[@data-testid="home-row-run-local-${run.id}"]`;
    const READ_ALLOWANCE = 5000;
    await until("the run's row under Cần bạn", 10000 + READ_ALLOWANCE, () => browser.$(row).isExisting());
    console.log(`      the gate was under "Cần bạn" of Trang chủ after ${Date.now() - opened} ms`);
  });
});
