/**
 * V2-9 QA, class E (IKE-354 rows R51 and R52): a real `claude` (haiku only) under an available agent definition. Not a CI test: it is outside
 * `e2e-real/*.spec.ts`. It runs on the REAL home folder (the claude login lives there), so it wipes `~/.iketerm-dev`: it refuses to start when that
 * folder exists (the owner moves it aside first, as for p9.qa.ts). Run one test at a time:
 * `IKETERM_E2E_RESET=1 WDIO_LOG_LEVEL=warn APP_BINARY_PATH=<debug binary with the webdriver feature> npx mocha --no-config --node-option experimental-strip-types --exit --timeout 900000 e2e-real/qa/v2.qa.ts --grep R51`
 * Every claude run names `claude-haiku-5-5` (the Role's model and the start's model) and the test asserts it in the process arguments. Only the flags
 * it checks are ever printed. No login, no logout, no credentials touched.
 */
import { expect } from "chai";
import { execFileSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { closeApp, dataDir, openApp, reset, stopHost, until } from "../session.ts";
import { call, saveWorkflow } from "../v2.ts";

const SANDBOX = "https://github.com/hakienit/iketerm-qa-sandbox.git";
const HAIKU = "claude-haiku-5-5";

/** The arguments of every process below `root`, from `ps` (the whole line stays in this function). */
function descendants(root: number): { pid: number; args: string[] }[] {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,args="], { encoding: "utf8" })
    .split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), line: m[3] }));
  const tree = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows) if (tree.has(r.ppid) && !tree.has(r.pid)) grew = !!tree.add(r.pid);
  }
  tree.delete(root);
  return rows.filter((r) => tree.has(r.pid)).map((r) => ({ pid: r.pid, args: r.line.split(" ") }));
}
const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
/** A process of ours that is the claude CLI in print mode: its first word is a path ending in `claude` (or `claude`), and it has `--output-format`. */
const isClaude = (args: string[]) => /(^|\/)claude$/.test(args[0] ?? "") && args.includes("--output-format");

describe("V2-9 class E on the real app: a real claude under an available definition", function () {
  this.timeout(900000);
  let browser: any;
  const work: string[] = [];

  before(function () {
    // the real home: never over the owner's own store
    // `V2QA_OWN_STORE=1`: a second run in a row, when the folder is the one the first run of this spec made (check its dates first)
    if (existsSync(join(homedir(), ".iketerm-dev")) && process.env.V2QA_OWN_STORE !== "1")
      throw new Error("~/.iketerm-dev exists: move it aside first (the EM does), this spec wipes it");
    if (process.env.IKETERM_E2E_RESET !== "1") throw new Error("set IKETERM_E2E_RESET=1");
  });
  beforeEach(async () => {
    browser = null;
    await reset();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  });
  afterEach(async function () {
    if (this.currentTest?.state === "failed")
      for (const f of ["host.log"])
        if (existsSync(join(dataDir, f))) console.log(`      ${f} tail: ${readFileSync(join(dataDir, f), "utf8").slice(-300).replace(/\s+/g, " ")}`);
    if (browser) await closeApp(browser);
    await stopHost();
  });
  after(() => {
    for (const d of work) rmSync(d, { recursive: true, force: true });
  });

  /** A Role of haiku with an available definition (`claude`), then a one-step workflow over it, started on `cwd`; the claude child is read while it runs. */
  async function runUnderDefinition(id: string, budget: object, cwd: string, extra: { agents?: Record<string, string> } = {}) {
    await call(browser, "role_save", { role: { id, name: `Agent ${id}`, instruction: "Answer in one short line.", model: HAIKU } });
    const made = (
      await call(browser, "host_agent_def_save", {
        args: {
          role: id,
          version: 0,
          limits: { runtime: "claude", ceiling: { modes: ["headless"], permissionModes: ["default"], allow: ["Read"] }, budget },
        },
      })
    ).agent;
    await call(browser, "host_agent_def_move", { args: { role: id, version: made.version, to: "available" } });
    await call(browser, "sandbox_set", { off: false, domains: [], onlyFenced: false, allowUnfenced: true });
    await saveWorkflow(browser, `wf-${id}`, id, "Reply with the single word OK. Use no tool.");
    const host = JSON.parse(readFileSync(join(dataDir, "host.json"), "utf8")).pid as number;
    const started = await call(browser, "wfrun_start", {
      start: {
        workflow: `wf-${id}`,
        task: "Say OK",
        cwd,
        runtime: "claude",
        model: HAIKU,
        permissions: { mode: "default", allow: ["Read"], deny: [] },
        ...(extra.agents ? { agents: extra.agents } : {}),
      },
    });
    let seen: string[] | null = null;
    const others = new Set<string>();
    const run = await until("the run to end", 360000, async () => {
      for (const p of descendants(host).filter((d) => isClaude(d.args))) {
        seen ??= p.args;
        others.add(valueOf(p.args, "--model") ?? "(none)");
      }
      const r = await call(browser, "wfrun_get", { id: started.id });
      return r.state !== "running" ? r : null;
    });
    return { run, seen: seen as string[] | null, models: [...others] };
  }

  /** The Execution of the run's first step: its end, turns and cost, as the host reports them (no result text). */
  async function execution(run: any) {
    const step = run.stages.flatMap((s: any) => s.steps)[0];
    const t = await call(browser, "task_get", { id: step.task });
    const e = t.executions.at(-1);
    console.log(`      execution: observed ${e.observed}, outcome ${e.outcome}, turns ${e.turns}, costUsd ${e.costUsd}; run state ${run.state}`);
    return e;
  }

  it("R51: a run under an available definition with turns 2 and cost 0.05 passes --max-turns 2, --max-budget-usd 0.05 and --model claude-haiku-5-5 to claude", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "iketerm-qa-v2-r51-"));
    work.push(cwd);
    execFileSync("git", ["init", "-q"], { cwd });
    const { run, seen, models } = await runUnderDefinition("r51", { maxTurns: 2, maxBudgetUsd: 0.05, maxSeconds: 180 }, realpathSync(cwd));
    expect(seen, "the claude child was seen in ps while it ran").to.not.equal(null);
    const flags = { model: valueOf(seen!, "--model"), turns: valueOf(seen!, "--max-turns"), budget: valueOf(seen!, "--max-budget-usd") };
    console.log(`      R51 flags: --model ${flags.model} --max-turns ${flags.turns} --max-budget-usd ${flags.budget}; models seen: ${models.join(",")}`);
    expect(models, "only haiku ever ran").to.deep.equal([HAIKU]);
    expect(flags).to.deep.equal({ model: HAIKU, turns: "2", budget: "0.05" });
    await execution(run);
    expect(["done", "failed", "cancelled"]).to.include(run.state);
  });

  it("R52: a bound repo agent of the QA sandbox repo runs once under haiku, the argument list carries --agents, and the run ends", async () => {
    const root = mkdtempSync(join(tmpdir(), "iketerm-qa-v2-r52-"));
    work.push(root);
    const cwd = join(root, "sandbox");
    execFileSync("git", ["clone", "-q", SANDBOX, cwd]);
    mkdirSync(join(cwd, ".claude", "agents"), { recursive: true });
    writeFileSync(
      join(cwd, ".claude", "agents", "qa-one.md"),
      "---\ndescription: Answers with one word\n---\nReply with the single word OK and nothing else.\n",
    );
    const { run, seen, models } = await runUnderDefinition("r52", { maxTurns: 3, maxBudgetUsd: 0.1, maxSeconds: 180 }, realpathSync(cwd), {
      agents: { r52: "qa-one" },
    });
    expect(seen, "the claude child was seen in ps while it ran").to.not.equal(null);
    console.log(
      `      R52 flags: --model ${valueOf(seen!, "--model")}; has --agents: ${seen!.includes("--agents")}; --agent ${valueOf(seen!, "--agent")}; models seen: ${models.join(",")}`,
    );
    expect(models, "only haiku ever ran").to.deep.equal([HAIKU]);
    expect(seen!.includes("--agents"), "the argument list carries --agents").to.equal(true);
    expect(valueOf(seen!, "--agent")).to.equal("qa-one");
    await execution(run);
    expect(["done", "failed", "cancelled"]).to.include(run.state);
  });
});
