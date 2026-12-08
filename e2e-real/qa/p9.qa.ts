/**
 * P9 phase-end QA on the real app (docs/qa-p9-manual.html rows 17 to 20, IKE-231): a real Claude (haiku only), the QA sandbox repo.
 * Not a CI test: it is outside `e2e-real/*.spec.ts`, so the manual workflow (no Claude there) never runs it. Run one test at a time with
 * `npx mocha --no-config --node-option experimental-strip-types --exit --timeout 900000 e2e-real/qa/p9.qa.ts --grep <name>`,
 * with APP_BINARY_PATH set, WDIO_LOG_LEVEL=warn and the developer's ~/.iketerm-dev moved aside (IKETERM_E2E_RESET=1).
 */
import { expect } from "chai";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { closeApp, events, invoke, openApp, reset, stopHost, until } from "../session.ts";

const SANDBOX = "https://github.com/hakienit/iketerm-qa-sandbox.git";
const HAIKU = "claude-haiku-5-5";
const stamp = Math.floor(Date.now() / 1000);
const work = join(process.env.QA_WORK ?? "/tmp", `iketerm-qa-p9-${stamp}`);
const elsewhere = join(process.env.QA_WORK ?? "/tmp", `iketerm-qa-p9-other-${stamp}`);
const sh = (cmd: string, args: string[], cwd = work) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** The tools that change things, refused to a read-only run (as the queue's "Chỉ đọc"). */
const CHANGES = ["Bash", "Edit", "Write", "NotebookEdit"];
const READ_ONLY = { mode: "default", allow: ["Read", "Grep", "Glob"], deny: CHANGES };

describe("P9 QA on the real app", function () {
  this.timeout(900000);
  let browser: any;

  beforeEach(async () => {
    browser = null;
    await reset();
    for (const d of [work, elsewhere]) rmSync(d, { recursive: true, force: true });
    execFileSync("git", ["clone", "-q", SANDBOX, work]);
    mkdirSync(elsewhere, { recursive: true });
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  });
  afterEach(async function () {
    if (this.currentTest?.state === "failed")
      for (const e of events().filter((e) => /^(subtask|note|wfrun|execution)\./.test(e.type)))
        console.log("event", e.type, JSON.stringify(e.data).slice(0, 300));
    if (browser) await closeApp(browser);
    await stopHost();
  });

  /** Makes a Task and runs it headless on haiku, read only, and waits for its end. */
  const run = async (title: string, prompt: string, cwd = work) => {
    const task = await invoke(browser, "task_create", { title, prompt, cwd });
    await invoke(browser, "execution_run", {
      task: task.id,
      runtime: "claude",
      mode: "headless",
      model: HAIKU,
      prompt,
      permissions: READ_ONLY,
      limits: { maxTurns: 8, maxSeconds: 240 },
      cwd,
    });
    const done = await until(`"${title}" to end`, 300000, async () => {
      const t = await invoke(browser, "task_get", { id: task.id });
      return ["succeeded", "failed", "cancelled"].includes(t.task.observed) ? t : null;
    });
    const e = done.executions.at(-1);
    console.log(title, done.task.observed, "cost", e.costUsd, "turns", e.turns, "result:", String(e.result ?? "").slice(0, 300));
    return { task, done, result: String(e.result ?? "") };
  };
  const pending = async (kind: string) => (await invoke<any[]>(browser, "api_request_list", { state: "pending" })).filter((r) => r.kind === kind);

  it("row 18: a haiku run proposes sub-tasks; one runs read only and lower, the other is refused", async () => {
    const parent = await run(
      `QA P9 sub-tasks ${stamp}`,
      "Read README.md. Then propose exactly two small follow-up tasks for this repository, as the host's instructions say. Change nothing.",
    );
    expect(parent.done.task.observed).to.equal("succeeded");
    expect(parent.result).to.not.include("iketerm-subtasks");
    const subs = await until("the proposals", 30000, async () => {
      const l = await pending("subtask");
      return l.length ? l : null;
    });
    console.log(
      "proposed",
      subs.map((r) => `${r.body.title} (${r.tokenId})`),
    );
    expect(subs.every((r) => r.tokenId === `agent:${parent.task.id}`)).to.equal(true);
    const whole = await invoke(browser, "api_request_get", { id: subs[0].id });
    console.log("ceiling", JSON.stringify(whole.body.ceiling));
    expect(whole.body.ceiling.model).to.equal(HAIKU);
    expect(whole.body.ceiling.deny).to.include.members(CHANGES);
    const approved = await invoke(browser, "api_request_approve", {
      id: subs[0].id,
      run: { workflow: "", task: "", cwd: "", permissions: { allow: [], deny: CHANGES }, limits: { maxTurns: 4 } },
    });
    for (const r of subs.slice(1)) await invoke(browser, "api_request_reject", { id: r.id });
    const child = await until("the sub-task to end", 300000, async () => {
      const t = await invoke(browser, "task_get", { id: approved.result });
      return ["succeeded", "failed", "cancelled"].includes(t.task.observed) ? t : null;
    });
    console.log("sub-task", child.task.title, child.task.observed, "decided by", child.task.decidedBy, "origin", child.task.origin);
    // it ran under the lower limit the user chose: done, or stopped by that limit; read only, so the repo is as it was
    const last = child.executions.at(-1);
    expect(child.task.observed === "succeeded" || /maximum number of turns/.test(last.failure ?? "")).to.equal(true, JSON.stringify(last));
    expect(child.task.origin).to.equal(`agent:${parent.task.id}`);
    expect(sh("git", ["status", "--porcelain"])).to.equal("");
  });

  it("row 20: the repo's notes reach a haiku run in the repo and not one elsewhere; a proposed note is approved; the log holds no note", async () => {
    const rule = `Always end your answer with the word QANOTE${stamp}.`;
    await invoke(browser, "note_add", { repo: work, text: rule });
    const inRepo = await run(
      `QA P9 notes ${stamp}`,
      "In one sentence, say what README.md is about. Then propose one note for this repository, as the host's instructions say.",
    );
    expect(inRepo.done.task.observed).to.equal("succeeded");
    expect(inRepo.result).to.include(`QANOTE${stamp}`);
    expect(inRepo.result).to.not.include("iketerm-notes");
    const other = await run(`QA P9 no notes ${stamp}`, "In one sentence, say what folder you are in.", elsewhere);
    expect(other.result).to.not.include(`QANOTE${stamp}`);
    const notes = await until("a proposed note", 30000, async () => {
      const l = await pending("note");
      return l.length ? l : null;
    });
    console.log("proposed note:", notes[0].body.text);
    await invoke(browser, "api_request_approve", { id: notes[0].id });
    const kept = await invoke<any>(browser, "note_list", { repo: work });
    console.log(
      "notes",
      kept.notes.map((n: any) => `${n.source}: ${n.text.slice(0, 80)}`),
    );
    expect(kept.notes.some((n: any) => n.source === `agent:${inRepo.task.id}`)).to.equal(true);
    const log = JSON.stringify(events());
    expect(log).to.not.include(rule);
    expect(log).to.not.include(notes[0].body.text);
  });

  it("rows 17 and 19: a workflow run lost to a restart goes on from its failed step; the evaluations count its runs", async () => {
    const step = (id: string, task: string) => ({ id, role: "dev", task });
    const stage = (id: string, task: string) => ({
      id,
      name: `Stage ${id}`,
      arrangement: "sequence",
      mode: "auto",
      steps: [step(`${id}a`, task)],
      fixLoop: null,
      gate: "",
    });
    await invoke(browser, "framework_import", {
      import: {
        roles: [{ id: "dev", name: "Dev", instruction: "You read the repository. You never change a file." }],
        workflows: [
          {
            id: "qa-two",
            name: "QA two stages",
            description: "",
            stages: [
              stage("s1", "Say in one sentence what README.md is about."),
              stage("s2", "List the files at the top of the repository, then read each one."),
            ],
          },
        ],
      },
    });
    const started = await invoke<any>(browser, "wfrun_start", {
      start: {
        workflow: "qa-two",
        task: `QA P9 resume ${stamp}`,
        cwd: work,
        runtime: "claude",
        model: HAIKU,
        permissions: READ_ONLY,
        limits: { maxTurns: 10, maxSeconds: 300 },
      },
    });
    await until(
      "stage 2 to run",
      300000,
      async () => (await invoke<any>(browser, "wfrun_get", { id: started.id })).stages?.find((s: any) => s.id === "s2")?.state === "running",
    );
    // the app and its host end mid-stage, as a quit would
    await closeApp(browser);
    await stopHost();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    const lost = await until("the run to be failed", 60000, async () => {
      const r = await invoke<any>(browser, "wfrun_get", { id: started.id });
      return r.state === "failed" ? r : null;
    });
    console.log("lost run", lost.state, JSON.stringify(lost.trace).slice(0, 200));
    await invoke(browser, "wfrun_resume", { id: started.id });
    const done = await until("the run to end again", 400000, async () => {
      const r = await invoke<any>(browser, "wfrun_get", { id: started.id });
      return r.state !== "running" ? r : null;
    });
    console.log(
      "resumed run",
      done.state,
      done.stages.map((s: any) => `${s.id}:${s.state}`),
    );
    expect(done.state).to.equal("done");
    expect(events().some((e) => e.type === "wfrun.resumed")).to.equal(true);

    // row 19: the evaluations count the run's steps under the workflow and the model asked
    const byFlow = await invoke<any>(browser, "eval_stats", { days: 7, by: "workflow" });
    const flow = byFlow.groups.find((g: any) => g.key === "qa-two");
    console.log("evaluations", JSON.stringify(flow));
    expect(flow.runs).to.be.at.least(3);
    expect(flow.succeeded).to.be.at.least(2);
    expect(flow.workflowRuns).to.equal(1);
    const byModel = await invoke<any>(browser, "eval_stats", { days: 7, by: "model" });
    expect(byModel.groups.map((g: any) => g.key)).to.include(HAIKU);
    expect(readFileSync(join(work, "README.md"), "utf8").length).to.be.greaterThan(0);
  });
});
