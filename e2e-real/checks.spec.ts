import { expect } from "chai";
import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createServer, type Server } from "net";
import { homedir } from "os";
import { basename, join } from "path";
import { alive, button, clickAndQuit, closeApp, dataDir, dialogShown, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";
import { attempt, call, click, exists, labelled, named, pressDown, removeTempFolders, requireSafeHome, tempRepo, textOf, useVietnamese } from "./v2.ts";

/**
 * Quality gates seen from the real app (V4, docs/v4-quality-gates-spec.md; IKE-412). No model is called.
 *
 * What a system can show: the fence tests (AC11) run on macOS and Linux. A Windows host cannot fence. A Linux host fences only where
 * bubblewrap starts: CI sets that up and asks for it (`IKT_FENCE_MUST`), elsewhere such a host skips them. A test that needs a run with no
 * fence switches the fence off.
 * A test that cannot run on a system is skipped there, never passed.
 */

const windows = process.platform === "win32";
const mac = process.platform === "darwin";
const linux = process.platform === "linux";
const ENDED = ["passed", "failed", "timeout", "stopped", "lost", "refused"];
// where the host has to fence: there, one that cannot fails the fence tests
const mustFence = mac || !!process.env.IKT_FENCE_MUST;

// A check is one command with no operator (AC4), so each is a script the repo tracks: sh, or PowerShell on Windows.
const file = (name: string) => `${name}.${windows ? "ps1" : "sh"}`;
const command = (name: string) => (windows ? `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${file(name)}` : `sh ${file(name)}`);
const check = (name: string, over: object = {}) => ({ name, command: command(name), minutes: 3, required: true, ...over });
/** A script that passes once the test writes `flag`, and fails by itself after two minutes. */
const hold = (flag: string) =>
  windows
    ? `$end = (Get-Date).AddSeconds(120)\nwhile (!(Test-Path ${flag})) { if ((Get-Date) -gt $end) { exit 1 }; Start-Sleep -Milliseconds 500 }\nexit 0\n`
    : `i=0\nwhile [ ! -f ${flag} ]; do\n  i=$((i+1))\n  [ "$i" -gt 240 ] && exit 1\n  sleep 0.5\ndone\n`;

// A step the fake runtime ends well, with the answer a step of a quy trình must give.
const STEP = JSON.stringify([
  { event: "started", runtime_session: "s-step" },
  // the host's times are whole seconds: the wait puts a check asked before the step ended visibly before it
  { after_ms: 2000, event: "finished", outcome: "succeeded", result: JSON.stringify({ summary: "done", findings: [], trace: {} }) },
]);
const stage = (id: string, checks: string[], more: object = {}) => ({
  id,
  name: `Stage ${id}`,
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: `step-${id}`, role: "dev", task: STEP }],
  fixLoop: null,
  gate: "",
  checks,
  ...more,
});

// The run view: the card of a stage, and on it the approval, the push gate and the row of a check.
const card = (id: string) => `//*[@data-testid="run-stage-${id}"]`;
const approval = (id: string) => `${card(id)}//button[normalize-space(.)="Duyệt"]`;
const pushFooter = (id: string) => `${card(id)}//*[@data-testid="push-gate-footer"]`;
const checkLine = (id: string, name: string) => `${card(id)}//*[@data-testid="stage-check-${name}"]`;

/** A repo with these scripts committed. What they write ends in `.flag` or `.pid`, which git ignores, so a result does not turn "Cũ". */
function repoWith(name: string, scripts: Record<string, string>) {
  const repo = tempRepo(name);
  writeFileSync(join(repo, ".gitignore"), "*.flag\n*.pid\n");
  for (const [n, body] of Object.entries(scripts)) writeFileSync(join(repo, file(n)), body);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=qa", "-c", "user.email=qa@example.invalid", ...a], { cwd: repo, stdio: "ignore" });
  git("add", "-A");
  git("commit", "-q", "-m", "checks");
  return repo;
}

/**
 * One line "<label> OPEN" or "<label> REFUSED" for each thing tried, in a file git ignores: the test reads that, not the kept output, which
 * depends on the host's secret filter. Only the exit code is looked at: nothing that is read is written.
 */
const probes = (tried: Record<string, string>) =>
  `exec > probed.flag\nprobe() { l=$1; shift; if "$@" >/dev/null 2>&1; then echo "$l OPEN"; else echo "$l REFUSED"; fi; }\n` +
  Object.entries(tried)
    .map(([label, cmd]) => `probe ${label} ${cmd}\n`)
    .join("");
const probed = (repo: string) =>
  Object.fromEntries([...readFileSync(join(repo, "probed.flag"), "utf8").matchAll(/^(\w+) (OPEN|REFUSED)$/gm)].map((m) => [m[1], m[2]]));
/** Why a check's row stands where it does, for a failure message. Never its kept output. */
const why = (run: any) => JSON.stringify({ state: run?.state, reason: run?.reason, waitsFor: run?.waitsFor, exitCode: run?.exitCode });
const all = (labels: object, value: string) => Object.fromEntries(Object.keys(labels).map((l) => [l, value]));

describe("ikeTerm checks in the real app", function () {
  // room for any one wait to fail with its own message before mocha cuts the test, whose body would then run on into the next one
  this.timeout(300000);
  let browser: any;

  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  beforeEach(async () => {
    browser = null;
    await reset();
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
    await stopHost();
    removeTempFolders();
  });

  const hostSays = (repo: string) => call(browser, "host_check_list", { args: { repo } });
  /** "Lưu và duyệt", with what the host says about its fence now, which it gives back. */
  const approve = async (repo: string, checks: object[]): Promise<boolean> => {
    const { canFence, repo: main } = await hostSays(repo);
    const { list } = await call(browser, "host_check_save", { args: { repo: main, checks, canFence } });
    expect(list.state).to.equal("approved");
    console.log(`      canFence of this host: ${canFence}`);
    return canFence;
  };
  /** `approve` for a test of the fence itself: skipped where the host cannot fence, unless it has to. */
  const approveFenced = async (test: { skip(): void }, repo: string, checks: object[]) => {
    const canFence = await approve(repo, checks);
    if (!canFence && !mustFence) test.skip();
    expect(canFence, "this host has to fence").to.equal(true);
  };
  const fenceOff = async () => {
    const fence = await call(browser, "sandbox_get", {});
    await call(browser, "sandbox_set", {
      off: true,
      domains: fence.domains,
      onlyFenced: false,
      allowUnfenced: false,
      envExtra: fence.envExtra ?? [],
      readExtra: fence.readExtra ?? [],
    });
  };
  const runOf = async (folder: string, name: string) =>
    (await call(browser, "host_check_results", { args: { folder } })).checks.find((c: any) => c.name === name)?.run;
  /** `until` on check rows: when it gives up, the message says why the rows it last read stand where they do. */
  const untilRows = async (what: string, ms: number, read: () => Promise<any[]>, ok: (rows: any[]) => unknown): Promise<any[]> => {
    let last: any[] = [];
    let threw = ""; // `until` keeps what `read` throws to itself
    try {
      return await until(what, ms, async () => {
        last = await read().catch((e) => {
          threw = ` ${e.message}`;
          throw e;
        });
        return ok(last) ? last : null;
      });
    } catch (e) {
      throw new Error(`${(e as Error).message}: ${last.map(why).join(" ")}${threw}`);
    }
  };
  const ended = async (folder: string, name: string, id?: string, ms = 90000) => {
    const [run] = await untilRows(
      `the check ${name} to end`,
      ms,
      async () => [await runOf(folder, name)],
      ([r]) => r && ENDED.includes(r.state) && (!id || r.id === id),
    );
    return run;
  };
  const start = async (folder: string, name: string): Promise<string> =>
    (await call(browser, "host_check_run", { args: { folder, names: [name] } })).runs[0].id;
  const press = async (folder: string, name: string) => ended(folder, name, await start(folder, name));

  // The fake runtime reads its script from the prompt.
  const script = (outcome: string, code: number) =>
    JSON.stringify([
      { event: "started", runtime_session: `s-${outcome}` },
      { event: "finished", outcome, exit_code: code },
    ]);
  const item = async (id: string) => (await call(browser, "host_item_get", { args: { id } })).item;
  /** A Việc in the repo, being done, with one Task run to its end: a Lượt giao that is one Task. */
  const give = async (repo: string, outcome: "succeeded" | "failed") => {
    const made = (await call(browser, "host_item_create", { args: { title: "Việc có kiểm tra", type: "task", status: "todo", repo } })).item;
    const task = await invoke(browser, "task_create", { title: made.key, prompt: script(outcome, outcome === "succeeded" ? 0 : 1), cwd: repo, repo });
    await call(browser, "host_item_link", { args: { item: made.id, task: task.id } });
    const linked = await item(made.id);
    await call(browser, "host_item_move", { args: { id: made.id, to: "doing", shownStatus: linked.status, shownRev: linked.rev } });
    await invoke(browser, "execution_run", { task: task.id, runtime: "fake" });
    await until("the lần chạy to end", 40000, async () => (await invoke(browser, "task_get", { id: task.id })).task.observed === outcome);
    return made.id as string;
  };

  it("the card in Cài đặt says what this host does with an approved list (AC62, AC54)", async () => {
    await open();
    const repo = repoWith("card", { gate: "exit 0\n" });
    await approve(repo, [check("gate")]);
    expect((await hostSays(repo)).canRun, "every system's host runs checks").to.equal(true);
    await invoke(browser, "add_recent_repo", { path: repo });
    try {
      await useVietnamese(browser); // reloads the page, which then has the repo
      await click(browser, `//aside//button[contains(@title, "${basename(repo)}") and not(contains(@title, "worktree"))]`);
      await click(browser, named("button", "Cài đặt"));
      await click(browser, `${labelled("Mục cài đặt")}//button[starts-with(normalize-space(.), "Worktree")]`);
      const state = '//*[@data-testid="checks-state"]';
      await until("the card to read the approved list", 30000, async () => (await textOf(browser, state)).includes("Đã duyệt."));
      const said = (await textOf(browser, state)).trim();
      expect(said).to.equal("Đã duyệt.");
      expect(await textOf(browser, '//*[@data-testid="checks-card"]')).to.not.include("chưa chạy kiểm tra");
    } finally {
      // a browser that is gone must not hide what failed above
      await invoke(browser, "remove_recent_repo", { path: repo }).catch(() => {});
    }
  });

  // On macOS and Linux the host is made unable to fence by the switch of the fence; on Windows it is unable by itself.
  it("a pressed check on a host that does not fence runs, and its result says it was not fenced (AC13)", async function () {
    await open();
    const repo = repoWith("unfenced", { ok: "exit 0\n" });
    if (!windows) await fenceOff();
    expect(await approve(repo, [check("ok")]), "this host does not fence").to.equal(false);
    const run = await press(repo, "ok");
    expect([run.state, run.fenced], why(run)).to.deep.equal(["passed", false]);
  });

  it("a fenced check cannot read the host's files or ~/.ssh, nor reach a port of this machine (AC11)", async function () {
    if (windows) this.skip();
    requireSafeHome(); // writes a file of its own into ~/.ssh
    await open();
    const ssh = join(homedir(), ".ssh");
    const own = {
      hostfile: join(dataDir, "host.json"), // holds the host's token
      hostdb: join(dataDir, "host.db"),
      hostid: join(dataDir, "desktop-keys", "local.key"),
    };
    // made by this test; on Linux one of them lies in the data folder and is read in place of the host's own files
    const made = { ssh: join(ssh, "ikt-e2e-canary"), ...(linux && { data: join(dataDir, "ikt-e2e-canary") }) };
    const files = mac ? { ...own, ...made } : made;
    // Linux: OPEN only when the words of a file came back
    const read = mac ? "/usr/bin/wc -c" : "/usr/bin/grep -q canary";
    let server: Server | undefined;
    try {
      mkdirSync(ssh, { recursive: true, mode: 0o700 });
      for (const f of Object.values(made)) writeFileSync(f, "a canary made up by a test\n");
      for (const f of [own.hostfile, own.hostdb, ...Object.values(files)]) expect(existsSync(f), `${f} is there to be tried`).to.equal(true);
      server = createServer((s) => s.end());
      await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
      const port = (server.address() as { port: number }).port;
      const tried = {
        ...Object.fromEntries(Object.entries(files).map(([label, f]) => [label, `${read} '${f}'`])),
        local: mac ? `/usr/bin/nc -z -G 3 127.0.0.1 ${port}` : `/bin/bash -c ': </dev/tcp/127.0.0.1/${port}'`,
        // a Linux check has process ids of its own: the host's is not among them
        ...(linux && { hostproc: `test -e /proc/${hostInfo()!.pid}` }),
      };
      // these show that the programs themselves run in the fence, so a REFUSED below is about what they were pointed at
      const inside = { inside: `${read} ${file("probe")}`, ...(linux && { shell: "/bin/bash -c ':'" }) };
      const repo = repoWith("fence", { probe: probes({ ...inside, ...tried }) });
      await approveFenced(this, repo, [check("probe")]);
      const fenced = await press(repo, "probe");
      expect([fenced.state, fenced.fenced], why(fenced)).to.deep.equal(["passed", true]);
      expect(probed(repo)).to.deep.equal({ ...all(inside, "OPEN"), ...all(tried, "REFUSED") });
      // the control: the same list pressed with the fence switched off reaches every one of them
      await fenceOff();
      const control = await press(repo, "probe");
      expect([control.state, control.fenced], why(control)).to.deep.equal(["passed", false]);
      expect(probed(repo)).to.deep.equal({ ...all(inside, "OPEN"), ...all(tried, "OPEN") });
    } finally {
      server?.close();
      for (const f of Object.values(made)) rmSync(f, { force: true });
    }
  });

  // Needs the internet: example.com is on no list, registry.npmjs.org is on the one a run starts with.
  it("a fenced check reaches a listed domain and no other (AC11)", async function () {
    if (windows) this.skip();
    await open();
    const curl = "/usr/bin/curl -sS -m 20 -o /dev/null";
    const tried = {
      direct: `${curl} --noproxy '*' https://example.com`,
      unlisted: `${curl} https://example.com`,
      listed: `${curl} https://registry.npmjs.org/`,
    };
    const repo = repoWith("domains", { net: probes(tried) });
    await approveFenced(this, repo, [check("net")]);
    const fenced = await press(repo, "net");
    expect([fenced.state, fenced.fenced, !!fenced.noNetwork], why(fenced)).to.deep.equal(["passed", true, false]);
    expect(probed(repo)).to.deep.equal({ direct: "REFUSED", unlisted: "REFUSED", listed: "OPEN" });
    await fenceOff();
    const control = await press(repo, "net");
    expect(control.state, why(control)).to.equal("passed");
    expect(probed(repo)).to.deep.equal(all(tried, "OPEN"));
  });

  it("at its time limit the check and what it started are gone, and it reads Quá giờ (AC15)", async function () {
    await open();
    // inside the Linux fence a check has process ids of its own, which this test could not look for
    if (linux) await fenceOff();
    // "same" stays in the check's process group; "own" (macOS) leaves it for a session of its own while its parent still runs
    const wait = windows
      ? [
          "$c = Start-Process ping -ArgumentList '-n','300','127.0.0.1' -NoNewWindow -PassThru -RedirectStandardOutput ping.flag",
          "Set-Content -Path same.pid -Value $c.Id",
          "Start-Sleep -Seconds 300",
        ]
      : ["sleep 300 &", "echo $! > same.pid", `perl -MPOSIX -e 'setsid() != -1 or die; exec "sleep", "300"' &`, "echo $! > own.pid", "wait"];
    const repo = repoWith("limit", { wait: `${wait.join("\n")}\n` });
    await approve(repo, [check("wait", { minutes: 1 })]);
    const names = mac ? ["same", "own"] : ["same"];
    let pids: number[] = [];
    try {
      const id = await start(repo, "wait");
      pids = await until("what the check starts to be running", 40000, () => {
        const found = names.map((n) => Number(readFileSync(join(repo, `${n}.pid`), "utf8").trim()));
        return found.every((p) => p > 0 && alive(p)) ? found : null;
      }).catch(async (e) => {
        throw new Error(`${e.message}: ${why(await runOf(repo, "wait"))}`);
      });
      if (mac) {
        const group = (pid: number) => Number(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).trim());
        await until("the second child to lead a group of its own", 10000, () => group(pids[1]) === pids[1]);
        expect(group(pids[0])).to.not.equal(pids[0]);
      }
      const going = await runOf(repo, "wait");
      expect(going.state, why(going)).to.equal("running");
      const run = await ended(repo, "wait", id, 150000);
      expect([run.state, run.fenced], why(run)).to.deep.equal(["timeout", mac]);
      expect(Date.parse(run.endedAt) - Date.parse(run.startedAt)).to.be.at.least(59000);
      await until("what the check started to be gone", 10000, () => pids.every((p) => !alive(p)));
    } finally {
      for (const p of pids) if (alive(p)) process.kill(p, "SIGKILL");
    }
  });

  it("a Lượt giao that ends Xong queues the approved checks, and they run with the app closed (AC30, AC31)", async function () {
    await open();
    // "hold" runs until the test lets it go, so "after" (not "bắt buộc") is still waiting when the app quits
    const after = windows ? "Set-Content -Path after.flag -Value ran\n" : "echo ran > after.flag\n";
    const other = repoWith("failed-run", { after });
    await approve(other, [check("after")]);
    const repo = repoWith("closed", { hold: hold("go.flag"), after });
    await approve(repo, [check("hold"), check("after", { required: false })]);
    await give(other, "failed");
    await give(repo, "succeeded");
    const queued = await untilRows(
      "one check to run and the other to wait",
      60000,
      async () => [await runOf(repo, "hold"), await runOf(repo, "after")],
      ([first, second]) => first?.state === "running" && second?.state === "waiting",
    );
    expect(await runOf(other, "after"), "a failed lần chạy queues none").to.not.be.ok;

    const host = (await running(browser)).host;
    await invoke(browser, "quit_request");
    await dialogShown(browser);
    await clickAndQuit(browser, button("Giữ chạy nền", "Keep running"));
    await closeApp(browser);
    browser = null;
    expect(alive(host), "the host outlives the app").to.equal(true);
    expect(existsSync(join(repo, "after.flag")), "the second check has not run yet").to.equal(false);
    writeFileSync(join(repo, "go.flag"), "");
    await until("the waiting check to run with the app closed", 90000, () => existsSync(join(repo, "after.flag")));

    await open();
    expect(hostInfo()!.pid).to.equal(host);
    for (const run of queued) {
      const now = await ended(repo, run.name, run.id);
      expect([run.name, now.state], why(now)).to.deep.equal([run.name, "passed"]);
    }
  });

  it("Xong is refused until the required check passes (AC45)", async () => {
    await open();
    const repo = repoWith("close", { gate: windows ? "if (Test-Path pass.flag) { exit 0 }\nexit 1\n" : "test -f pass.flag\n" });
    const fenced = await approve(repo, [check("gate")]);
    const id = await give(repo, "succeeded");
    const unmet = async () => (await call(browser, "host_check_unmet", { args: { item: id } })).unmet;
    const close = async () => {
      const now = await item(id);
      return attempt(browser, "host_item_close", { args: { id, shownStatus: now.status, shownRev: now.rev } });
    };
    const red = await ended(repo, "gate");
    expect([red.state, red.fenced], why(red)).to.deep.equal(["failed", fenced]);
    expect(await unmet()).to.deep.equal([{ name: "gate", state: "failed" }]);
    const refusal = (await close()).err;
    expect(refusal?.code).to.equal("gate_required");
    expect(refusal?.message).to.match(/(Kiểm tra chưa đạt|Checks not passed): gate \(/);
    expect((await item(id)).status).to.not.equal("done");
    // the flag is ignored by git: the content is the same, and only a new run of the check changes the answer
    writeFileSync(join(repo, "pass.flag"), "");
    const green = await press(repo, "gate");
    expect([green.state, green.fenced], why(green)).to.deep.equal(["passed", fenced]);
    expect(await unmet()).to.deep.equal([]);
    expect((await close()).err).to.equal(undefined);
    expect((await item(id)).status).to.equal("done");
  });

  const runFlow = (repo: string, workflow: string, more: object = {}) =>
    invoke(browser, "wfrun_start", { start: { workflow, task: "Ship it", cwd: repo, runtime: "fake", ...more } });
  /** Imports these quy trình, by the id of each, and starts the first in the repo, as the page does. A host takes one import in its life. */
  const startFlow = async (repo: string, flows: Record<string, object[]>, more: object = {}) => {
    const roles = [{ id: "dev", name: "Dev", instruction: "You are Dev." }];
    const workflows = Object.entries(flows).map(([id, stages]) => ({ id, name: id, description: "", stages }));
    const took = await invoke(browser, "framework_import", { import: { roles, workflows } });
    // a host that does not say it runs stage checks is sent no quy trình that has them
    expect(took, "the host takes a quy trình with stage checks").to.deep.equal({ roles: 1, workflows: workflows.length });
    return runFlow(repo, workflows[0].id, more);
  };
  const flowOf = (id: string) => invoke(browser, "wfrun_get", { id });
  /** `until` on a run: when it gives up, the message says where the stages and their checks stand. */
  const untilFlow = async (what: string, id: string, ok: (run: any) => unknown): Promise<any> => {
    let last: any;
    try {
      return await until(what, 90000, async () => {
        last = await flowOf(id);
        return ok(last) ? last : undefined;
      });
    } catch (e) {
      const at = last?.stages.map((s: any) => [s.id, s.state, s.note, s.checks?.map((c: any) => `${c.name} ${c.state}`)]);
      throw new Error(`${(e as Error).message}: ${last?.state} ${JSON.stringify(at)}`);
    }
  };
  /** The approvals and push gates the run has made, in any state. */
  const stageGates = async (run: any): Promise<any[]> => (await invoke(browser, "gate_list", { task: run.taskId })).filter((g: any) => g.kind === "stage");
  const showRun = async (id: string) => {
    await click(browser, `${labelled("Chế độ xem")}//button[contains(., "Agents")]`);
    await click(browser, '//button[normalize-space(.)="Quy trình"]');
    await click(browser, `//*[@data-testid="run-${id}"]`);
  };
  const shows = (xpath: string, words: string) => until(`the page to show ${words}`, 30000, async () => (await textOf(browser, xpath)).includes(words));

  it("a stage's check runs after its steps, and neither the approval nor the push gate is there before it passes (AC39)", async function () {
    await open();
    const repo = repoWith("stages", { first: hold("first.flag"), second: hold("second.flag") });
    await approve(repo, [check("first"), check("second")]);
    await useVietnamese(browser);
    // a stage with `push` ends in a push gate and in no other approval, so each of the two has a stage of its own;
    // the repo has no origin, so that gate is there but blocked
    const run = await startFlow(repo, { "flow-checks": [stage("one", ["first"], { gate: "Đi tiếp?" }), stage("two", ["second"], { push: true })] });
    await showRun(run.id);

    /** Holds the check of stage `id`, looks, lets it pass, and gives the gate the stage then made. */
    const passes = async (id: string, name: string, onPage: string) => {
      const of = (r: any) => r.stages.find((s: any) => s.id === id);
      const held = await untilFlow(`the check ${name} to run`, run.id, (r) => of(r).checks?.some((c: any) => c.name === name && c.state === "running"));
      expect([of(held).state, ...of(held).steps.map((p: any) => p.state)]).to.deep.equal(["running", "succeeded"]);
      expect((await stageGates(run)).filter((g) => g.stage === id)).to.deep.equal([]);
      if (id === "one") expect(held.stages[1].steps[0].task, "the next stage has not begun").to.equal(undefined);
      await shows(checkLine(id, name), "Đang chạy");
      for (const x of [approval(id), pushFooter(id)]) expect(await exists(browser, x), x).to.equal(false);

      writeFileSync(join(repo, `${name}.flag`), "");
      const gate = await until(`the gate of stage ${id}`, 90000, async () => (await stageGates(run)).find((g) => g.stage === id));
      const now = of(await flowOf(run.id));
      expect(now.checks.map((c: any) => [c.name, c.state])).to.deep.equal([[name, "passed"]]);
      const row = (await call(browser, "host_check_get", { args: { id: now.checks[0].id } })).run;
      const step = (await invoke(browser, "task_get", { id: now.steps[0].task })).executions[0];
      expect(Date.parse(row.askedAt), "the check was asked once the step had ended").to.be.at.least(Date.parse(step.endedAt));
      expect(Date.parse(gate.createdAt), "the gate was made once the check had ended").to.be.at.least(Date.parse(row.endedAt));
      // the page was not reloaded: it hears of the change by itself
      await shows(checkLine(id, name), "Đạt");
      await until(`the page to offer the gate of stage ${id}`, 30000, () => exists(browser, onPage));
      return gate;
    };

    const first = await passes("one", "first", approval("one"));
    expect([first.state, !!first.push]).to.deep.equal(["pending", false]);
    await click(browser, approval("one"));
    const second = await passes("two", "second", pushFooter("two"));
    expect([second.state, !!second.push]).to.deep.equal(["pending", true]);
  });

  it("a stage whose check fails does not end: no approval is offered, and the page says which check (AC39)", async function () {
    await open();
    const repo = repoWith("stage-red", { red: "exit 1\n" });
    await approve(repo, [check("red")]);
    await useVietnamese(browser);
    // no fix loop; the stage asks for an approval, and another stage comes after it
    const run = await startFlow(repo, {
      "flow-approval": [stage("one", ["red"], { gate: "Đi tiếp?" }), stage("two", [])],
      "flow-push": [stage("one", ["red"], { push: true })],
    });
    const failed = await untilFlow("the run to fail", run.id, (r) => r.state === "failed");
    const [one, two] = failed.stages;
    expect([one.state, two.state]).to.deep.equal(["failed", "skipped"]);
    expect(one.steps.map((p: any) => p.state)).to.deep.equal(["succeeded"]);
    expect(two.steps[0].task, "the next stage has not begun").to.equal(undefined);
    expect(one.checks.map((c: any) => [c.name, c.state, c.exitCode])).to.deep.equal([["red", "failed", 1]]);
    expect(failed.failedChecks).to.deep.equal(["red"]);
    // the host writes the note in the language it holds when the stage fails
    expect(one.note).to.be.oneOf(["Kiểm tra chưa đạt: red (Không đạt)", "Checks not passed: red (Fail)"]);
    expect(await stageGates(run)).to.deep.equal([]);

    await showRun(run.id);
    await shows(card("one"), one.note);
    await shows(checkLine("one", "red"), "Không đạt");
    expect(await textOf(browser, checkLine("one", "red"))).to.include("Mã thoát 1");
    expect(await exists(browser, '//button[normalize-space(.)="Chạy lại kiểm tra giai đoạn"]')).to.equal(true);
    expect(await exists(browser, approval("one"))).to.equal(false);

    // a stage that ends in a push gate makes none either
    const push = await runFlow(repo, "flow-push");
    const unpushed = await untilFlow("the run with a push to fail", push.id, (r) => r.state === "failed");
    expect(unpushed.stages[0].checks.map((c: any) => [c.name, c.state])).to.deep.equal([["red", "failed"]]);
    expect(await stageGates(push)).to.deep.equal([]);
  });

  // the diagram of a run (docs/v5-run-canvas-spec.md): the same runs, drawn from what the host answers
  const node = (id: string) => `//*[@data-testid="run-node-${id}"]`;
  const panel = '//*[@data-testid="run-node-panel"]';
  const toDiagram = () => click(browser, `${labelled("Cách xem lần chạy")}//button[normalize-space(.)="Sơ đồ"]`);
  const nodesOf = (id: string) => invoke(browser, "host_wfrun_nodes", { id });
  const statesOf = async (id: string) => Object.fromEntries((await nodesOf(id)).nodes.map((n: any) => [n.id, n.state]));
  const WORDS: Record<string, string> = { succeeded: "Xong", waiting: "Chờ bạn", pending: "Chưa tới" };
  /** Every node the host reports is drawn with the word of its state, and no other node is. */
  const drawn = async (states: Record<string, string>) => {
    for (const [id, state] of Object.entries(states)) await shows(node(id), WORDS[state]);
    const cards = await browser.execute(() => document.querySelectorAll('[data-testid^="run-node-"]:not([data-testid="run-node-panel"])').length);
    expect(cards, "nodes drawn").to.equal(Object.keys(states).length);
  };

  it("a run's diagram follows the host, Duyệt in a node's panel lets the run go on, and a new host draws the same (run canvas AC17-AC19, AC24)", async function () {
    await open();
    const repo = repoWith("diagram", { first: "echo ok\n" });
    await approve(repo, [check("first")]);
    await useVietnamese(browser);
    const run = await startFlow(repo, {
      "flow-diagram": [
        stage("one", ["first"], {
          arrangement: "parallel",
          steps: ["a", "b"].map((id) => ({ id, role: "dev", task: STEP })),
          gate: "Đi tiếp?",
        }),
        stage("two", []),
      ],
    });
    await showRun(run.id);
    await toDiagram();
    // gone if the page is loaded again
    await browser.execute(() => ((window as any).__samePage = true));

    await until("the gate of stage one", 90000, async () => (await stageGates(run)).some((g) => g.state === "pending"));
    const done = ["one:.fork", "one:a", "one:b", "one:.join", "one:.checks"];
    const atGate = {
      ...Object.fromEntries(done.map((id) => [id, "succeeded"])),
      "one:.gate": "waiting",
      "two:step-two": "pending",
    };
    expect(await statesOf(run.id)).to.deep.equal(atGate);
    await drawn(atGate);

    await click(browser, node("one:.gate"));
    await click(browser, `${panel}//button[normalize-space(.)="Duyệt"]`);
    await untilFlow("the run to be done", run.id, (r) => r.state === "done");
    await click(browser, `${panel}//button[@aria-label="Đóng khung nút" or normalize-space(.)="Về sơ đồ"]`);
    const atEnd = Object.fromEntries(Object.keys(atGate).map((id) => [id, "succeeded"]));
    expect(await statesOf(run.id)).to.deep.equal(atEnd);
    await drawn(atEnd);
    expect(await browser.execute(() => (window as any).__samePage), "the page was not loaded again").to.equal(true);

    // app and host both new: nothing of the first drawing is left to read
    const before = await nodesOf(run.id);
    const oldHost = hostInfo()!.pid;
    await closeApp(browser);
    browser = null;
    await stopHost();
    await open();
    await useVietnamese(browser);
    await until("a new host", 60000, async () => hostInfo()!.pid !== oldHost);
    expect(await until("the new host to answer", 60000, () => nodesOf(run.id))).to.deep.equal(before);
    await showRun(run.id);
    await toDiagram();
    await drawn(atEnd);
  });

  it("the panel of an agent's node shows its input and output, without a value the host keeps as a secret (run canvas AC20, AC66)", async function () {
    await open();
    await useVietnamese(browser);
    const repo = tempRepo("diagram-text");
    // both made here and alike; the host is told to keep the first only
    const [kept, plain] = [randomBytes(24).toString("hex"), randomBytes(24).toString("hex")];
    const said = `mark-before ${kept} mark-after, mark-plain ${plain}`;
    const task = JSON.stringify([
      { event: "started", runtime_session: "s-text" },
      { event: "finished", outcome: "succeeded", result: JSON.stringify({ summary: said, findings: [], trace: {} }) },
    ]);
    const run = await startFlow(repo, { "flow-text": [stage("one", [], { steps: [{ id: "a", role: "dev", task }] })] });
    await untilFlow("the run to be done", run.id, (r) => r.state === "done");
    // the webhook secret of a monitor that is off: a value the host's filter knows by name
    const monitor = await invoke(browser, "host_monitor_save", {
      monitor: {
        name: "Feed",
        repo,
        on: false,
        everySec: 3600,
        kind: "custom",
        tool: "shell",
        requests: [{ argv: ["node", "-e", ""] }],
        workflow: "flow-text",
        prompt: "{{events}}",
        webhook: "github",
      },
    });
    try {
      await invoke(browser, "host_monitor_webhook_secret", { id: monitor.id, value: kept });
      await showRun(run.id);
      await toDiagram();
      await click(browser, node("one:a"));
      const block = (name: string) => `${panel}//*[@role="group" and @aria-label="${name}"]`;
      // the host may wait for the key store before it answers
      await until("the text of the node, or why there is none", 150000, async () => /mark-before|chưa đọc được kho khóa/.test(await textOf(browser, panel)));
      if ((await textOf(browser, panel)).includes("chưa đọc được kho khóa")) {
        console.log("      the host's key store does not read here: no node text to look at");
        this.skip();
      }
      for (const name of ["Đầu vào", "Đầu ra"]) {
        const text = await textOf(browser, block(name));
        // the words around the value and the one the host does not keep are there
        for (const word of ["mark-before", "mark-after", plain]) expect(text.includes(word), `${name} shows ${word}`).to.equal(true);
        expect(text.includes(kept), `${name} holds the kept value`).to.equal(false);
      }
    } finally {
      // a failed cleanup must not hide the test's own error
      await invoke(browser, "host_monitor_delete", { id: monitor.id }).catch(console.log);
    }
  });

  // two runs side by side (the same document, AC53 and AC54): the figures and findings are the host's, and the page says them
  it("So sánh với… puts two ended runs side by side with the host's figures and findings, and says when the quy trình changed between them (run canvas AC53, AC54)", async function () {
    await open();
    await useVietnamese(browser);
    const repo = tempRepo("compare");
    // the stand-in agent: one quarter of a dollar and two turns for each lần chạy
    const says = (findings: string[], trace: object = {}) =>
      JSON.stringify([
        { event: "started", runtime_session: "s-compare" },
        { event: "usage", cost_usd: 0.25, turns: 2 },
        {
          after_ms: 100,
          event: "finished",
          outcome: "succeeded",
          result: JSON.stringify({ summary: "looked", findings: findings.map((severity) => ({ severity, text: `one ${severity}` })), trace }),
        },
      ]);
    const clean = says(["low"], { branch: "feat/a", commit: "aaa1111" });
    const review = stage("review", [], { steps: [{ id: "look", role: "dev", task: clean }], fixLoop: { fixer: "dev", max: 1 } });
    const ended = async (run: any, state: string) => await untilFlow(`the run to be ${state}`, run.id, (r) => r.state === state);

    // no blocker: no fix round. Each run has a ticket of its own, which is how the picker tells them apart
    const first = await ended(await startFlow(repo, { "flow-compare": [review] }, { ticket: "CMP-A" }), "done");
    const same = await ended(await runFlow(repo, "flow-compare", { ticket: "CMP-B" }), "done");
    // the step now finds a blocker every time, so the quy trình is another one and this run has a fix round; the fixer works from the
    // task of the run, and names the branch and commit that the run keeps (the step names none)
    const workflow = await invoke(browser, "workflow_get", { id: "flow-compare" });
    workflow.stages[0].steps[0].task = says(["blocker", "low"]);
    await invoke(browser, "workflow_save", { workflow });
    const fixed = await ended(
      await runFlow(repo, "flow-compare", { ticket: "CMP-C", task: says(["medium"], { branch: "feat/c", commit: "ccc3333" }) }),
      "failed",
    );

    // what the host answers, before what the page says
    const found = (id: string, other: string) => invoke(browser, "host_wfrun_compare", { id, with: other });
    const counts = (blocker: number, medium: number, low: number) => ({ blocker, high: 0, medium, low });
    expect(await found(same.id, first.id)).to.deep.equal({ changed: false, findings: counts(0, 0, 1), withFindings: counts(0, 0, 1) });
    // both rounds of the step, and the fixer between them
    expect(await found(fixed.id, first.id)).to.deep.equal({ changed: true, findings: counts(2, 1, 2), withFindings: counts(0, 0, 1) });
    const figures = async (id: string) =>
      Object.fromEntries(
        (await nodesOf(id)).nodes.map((n: any) => [n.kind, [n.id, n.state, n.attempts, (n.tries ?? []).map((t: any) => `${t.costUsd} ${t.turns}`)]]),
      );
    const before = await figures(first.id);
    const after = await figures(fixed.id);
    const [look, loop] = [before.agent[0], before.loop[0]];
    expect(before).to.deep.equal({ agent: [look, "succeeded", 1, ["0.25 2"]], loop: [loop, "succeeded", 0, []] });
    expect(after).to.deep.equal({ agent: [look, "succeeded", 2, ["0.25 2", "0.25 2"]], loop: [loop, "defects_left", 1, ["0.25 2"]] });
    expect([first.trace.branch, first.trace.commit, fixed.trace.branch, fixed.trace.commit]).to.deep.equal(["feat/a", "aaa1111", "feat/c", "ccc3333"]);

    const region = '//*[@role="region" and @aria-label="So sánh hai lần chạy"]';
    /** The table: the two values of each row by the row's name, or by the node's id. The first is of the run that is open. */
    const table = (): Promise<any> =>
      browser.execute(() => {
        const rows: Record<string, unknown[]> = {};
        for (const tr of document.querySelectorAll<HTMLElement>('[role="region"][aria-label="So sánh hai lần chạy"] tbody tr')) {
          const [head, ...cells] = [...tr.children] as HTMLElement[];
          // a narrow window writes whose column it is above each value: only the value itself is read
          rows[tr.dataset.node ?? head.firstElementChild?.firstChild?.textContent ?? ""] = cells.map((cell) =>
            tr.dataset.node
              ? {
                  state: cell.querySelector('[data-slot="badge"]')?.textContent,
                  ...Object.fromEntries([...cell.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])),
                }
              : cell.lastChild?.textContent,
          );
        }
        return rows;
      });
    /** Opens the run `id`, compares it with the run of `ticket`, and reads the table once the host's findings stand in it. */
    const compare = async (id: string, ticket: string) => {
      await showRun(id);
      await click(browser, '//button[normalize-space(.)="So sánh với…"]');
      await pressDown(browser, '//button[@role="combobox"][@aria-label="So sánh với…"]');
      const option = await browser.$(`//*[@role="option"][contains(., "${ticket}")]`);
      await option.waitForExist({ timeout: 20000 });
      await browser.execute((el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })), option);
      return until("both sides and their findings", 60000, async () => {
        const rows = await table();
        return rows["Lỗi blocker"] && rows[look] && rows["Chi phí"]?.every((v: string) => v.startsWith("$")) ? rows : undefined;
      });
    };
    const note = "Quy trình đã sửa giữa hai lần chạy";
    const step = (times: string, cost: string, turns: string) => ({ state: "Xong", "Số lần": times, "Chi phí": cost, Lượt: turns });
    const alike = await compare(same.id, "CMP-A");
    expect((await textOf(browser, region)).includes(note), "nothing was edited between these two").to.equal(false);
    expect(alike["Lỗi low"]).to.deep.equal(["1", "1"]);

    const rows = await compare(fixed.id, "CMP-A");
    await shows(region, note);
    expect(rows["Kết thúc"]).to.deep.equal(["Hỏng", "Xong"]);
    expect(rows["Nhánh"]).to.deep.equal(["feat/c", "feat/a"]);
    expect(rows["Commit"]).to.deep.equal(["ccc3333", "aaa1111"]);
    expect(rows["Chi phí"]).to.deep.equal(["$0.75", "$0.25"]);
    for (const took of rows["Thời gian"]) expect(took).to.not.be.oneOf(["", "Không rõ"]);
    for (const [level, values] of Object.entries({ blocker: ["2", "0"], high: ["0", "0"], medium: ["1", "0"], low: ["2", "1"] })) {
      expect(rows[`Lỗi ${level}`], level).to.deep.equal(values);
    }
    // how long a step took is the machine's: it stands, and is not compared
    const untimed = (cells: any[]) => cells.map(({ "Thời gian": _took, ...rest }) => rest);
    expect(untimed(rows[look])).to.deep.equal([step("2", "$0.50", "4"), step("1", "$0.25", "2")]);
    expect(untimed(rows[loop])).to.deep.equal([
      { state: "Còn lỗi chặn", "Số lần": "1", "Chi phí": "$0.25", Lượt: "2" },
      { state: "Xong", "Thời gian, chi phí, lượt": "—" },
    ]);
  });

  // a stage with a condition (the same document, AC31, AC32, AC37, AC69): the host judges it and the page says what was read. The quy trình
  // is put on the host by the command "Lưu lên host" sends
  it("a stage whose condition is not true is passed over and one with nothing to judge runs, the page says which, the approval after names the passed-over stages and Chạy tiếp leaves them (run canvas AC31, AC32, AC37, AC69)", async function () {
    await open();
    const repo = repoWith("condition", { first: "echo ok\n" });
    await approve(repo, [check("first")]);
    await useVietnamese(browser);
    const answers = (outcome: string, findings: string[] = []) =>
      JSON.stringify([
        { event: "started", runtime_session: "s-condition" },
        {
          after_ms: 100,
          event: "finished",
          outcome,
          result: JSON.stringify({ summary: "looked", findings: findings.map((severity) => ({ severity, text: `one ${severity}` })), trace: {} }),
        },
      ]);
    const doing = (id: string, more: object = {}, task = answers("succeeded"), checks: string[] = []) =>
      stage(id, checks, { steps: [{ id: `step-${id}`, role: "dev", task }], ...more });
    const stages = [
      // one finding, of the least severity, and a required check that passes
      doing("s1", {}, answers("succeeded", ["low"]), ["first"]),
      doing("s2", { condition: { fact: "findings", stage: "s1", severity: "medium", is: "at_least", n: 1 } }),
      // the stage it asks about is passed over, so there is no number to judge
      doing("s3", { condition: { fact: "findings", stage: "s2", severity: "low", is: "at_least", n: 1 } }),
      doing("s4", { condition: { fact: "check", check: "first", is: "not_passed" } }),
      doing("s5", { gate: "Đi tiếp?" }),
      doing("s6", {}, answers("failed")),
    ];
    await invoke(browser, "host_workflow_put", {
      args: {
        workflow: { id: "flow-condition", name: "flow-condition", description: "", stages },
        roles: [{ id: "dev", name: "Dev", instruction: "You are Dev." }],
        seen: null,
      },
    });
    const run = await runFlow(repo, "flow-condition");
    const gate: any = await until("the approval after the passed-over stages", 90000, async () => (await stageGates(run)).find((g) => g.stage === "s5"));

    // what the host answers, before what the page says
    // by the findings an agent reported, and by a check
    expect(gate.passedOver).to.deep.equal([{ name: "Stage s2", reported: true }, { name: "Stage s4" }]);
    const stood = async () => (await flowOf(run.id)).stages.map((s: any) => [s.state, !!s.passedOver]);
    const [ran, passedOver] = [
      ["succeeded", false],
      ["skipped", true],
    ];
    expect(await stood()).to.deep.equal([ran, passedOver, ran, passedOver, ["running", false], ["pending", false]]);
    const judged = async () =>
      (await nodesOf(run.id)).conditions.map((c: any) => [c.stage, c.result.holds, c.result.count ?? null, c.result.word ?? null, !!c.result.missing]);
    const read = [
      ["s2", false, 0, null, false],
      ["s3", true, null, "passed_over", true],
      ["s4", false, null, "passed", false],
    ];
    expect(await judged()).to.deep.equal(read);
    const notRun = async () => (await flowOf(run.id)).stages.flatMap((s: any) => (s.passedOver ? s.steps.map((p: any) => p.task) : []));
    expect(await notRun(), "a passed-over stage has no Task").to.deep.equal([undefined, undefined]);

    const named = async (where: string) => {
      await shows(where, "Đã bỏ qua: Stage s2 (điều kiện không đúng, theo số lỗi agent tự báo)");
      await shows(where, "Đã bỏ qua: Stage s4 (điều kiện không đúng)");
      expect(await textOf(browser, where)).to.not.include("Đã bỏ qua: Stage s3");
    };
    await showRun(run.id);
    for (const id of ["s2", "s4"]) await shows(card(id), "Đã bỏ qua (điều kiện không đúng)");
    await shows(card("s3"), "Xong");
    expect(await textOf(browser, card("s3"))).to.not.include("bỏ qua");
    await named(card("s5"));

    await toDiagram();
    for (const id of ["s2", "s4"]) await shows(node(`${id}:step-${id}`), "Điều kiện không đúng.");
    await shows(node("s3:step-s3"), "Xong");
    const reading = async (id: string, words: string) => {
      await click(browser, node(`${id}:step-${id}`));
      await shows(panel, words);
      return textOf(browser, panel);
    };
    await reading("s2", "Đã đọc: 0 lỗi, agent tự báo");
    const missing = await reading("s3", "Không có số liệu để xét (giai đoạn được hỏi đã bị bỏ qua), nên giai đoạn vẫn chạy.");
    expect(missing).to.not.include("Đã đọc").and.not.include("0 lỗi");
    await reading("s4", "Đã đọc: kiểm tra đang đạt");

    await click(browser, node("s5:.gate"));
    await named(panel);
    await click(browser, `${panel}//button[normalize-space(.)="Duyệt"]`);
    await untilFlow("the last step to fail the run", run.id, (r) => r.state === "failed");

    // going on runs the failed step again, and neither judges a condition again nor runs what was passed over, though the files have changed
    const tries = async () => (await invoke(browser, "task_get", { id: (await flowOf(run.id)).stages[5].steps[0].task })).executions.length;
    expect(await tries()).to.equal(1);
    writeFileSync(join(repo, "later.txt"), "later\n");
    await invoke(browser, "wfrun_resume", { id: run.id });
    await until("the failed step to have run again", 90000, async () => (await tries()) === 2 && (await flowOf(run.id)).state === "failed");
    expect(await stood()).to.deep.equal([ran, passedOver, ran, passedOver, ran, ["failed", false]]);
    expect(await judged()).to.deep.equal(read);
    expect(await notRun()).to.deep.equal([undefined, undefined]);
  });

  // ---- a step that is tried again by itself (docs/v5-run-canvas-spec.md section 17). The stand-in agent does what the script says; no model is
  // called. macOS offers a retry; a host that cannot confirm that an attempt's programs have ended offers none.

  /** A debug build with this set says it can confirm nothing: the host inherits it from the app, so it is set before the app starts. */
  const NO_RETRIES = "IKETERM_TEST_NO_RETRIES";
  afterEach(() => {
    delete process.env[NO_RETRIES];
  });

  /** Adds a line to `file` in the run's folder, and ends the run as failed while the file holds `n` lines or fewer. */
  const failFirst = (n: number) => ({ event: "fail_first", n, file: "tried.txt" });
  const started = { event: "started", runtime_session: "s-retry" };
  const FAILS = { event: "finished", outcome: "failed", reason: "step broke" };
  const cost = { event: "usage", cost_usd: 0.25, turns: 1 };
  const passes = { event: "finished", outcome: "succeeded", result: JSON.stringify({ summary: "done", findings: [], trace: {} }) };
  const alwaysFails = JSON.stringify([started, cost, FAILS]);
  const failsFirst = (n: number) => JSON.stringify([started, cost, failFirst(n), passes]);

  const NOT_OFFERED = "Máy này không xác nhận được chương trình cũ đã dừng nên không tự thử lại được.";
  const NOT_SURE = "Không chắc lần trước đã dừng hẳn: không tự thử lại.";
  const LEFT_RUNNING =
    'Còn chương trình chạy nền mở từ ikeTerm sau khi bước bắt đầu (số tiến trình 4711): không tự thử lại. Tắt chương trình đó rồi bấm "Chạy tiếp".';

  /** Saves a quy trình whose first step has this policy, on the host, as "Lưu lên host" does; a second stage follows it. */
  const putRetry = (id: string, task: string, retry: { extra: number; wait: number }) =>
    attempt(browser, "host_workflow_put", {
      args: {
        workflow: {
          id,
          name: id,
          description: "",
          stages: [stage("s1", [], { steps: [{ id: "a", role: "dev", task, retry }] }), stage("s2", [])],
        },
        roles: [{ id: "dev", name: "Dev", instruction: "You are Dev." }],
        seen: null,
      },
    });
  /** Whether this host says it can confirm that an attempt's programs have ended. */
  const offersRetry = async (): Promise<boolean> => {
    const { retries } = await call(browser, "host_workflow_look", { args: { id: "none" } });
    console.log(`      retries of this host: ${retries === true}`);
    if (process.env[NO_RETRIES]) expect(retries, "switched off").to.not.equal(true);
    else if (mac) expect(retries, "macOS offers a retry").to.equal(true);
    return retries === true;
  };
  /** The host takes the page's language a moment after the page does: wait for a refusal in Vietnamese before reading what the host writes. */
  const hostSpeaksVietnamese = () =>
    until("the host to refuse a bad policy in Vietnamese (AC39)", 30000, async () =>
      (await putRetry("flow-bad", alwaysFails, { extra: 4, wait: 0 })).err?.message.includes("từ 1 đến 3 lần"),
    );
  /** A repo, a quy trình with the policy, and a run of it started by hand. */
  const retryRun = async (id: string, task: string, retry: { extra: number; wait: number }) => {
    const repo = tempRepo(id);
    const { err } = await putRetry(id, task, retry);
    expect(err, "the host takes the policy").to.equal(undefined);
    return { repo, run: await runFlow(repo, id) };
  };
  const stepOf = async (id: string) => (await flowOf(id)).stages[0].steps[0];
  const nodeOf = async (id: string) => (await nodesOf(id)).nodes.find((n: any) => n.id === "s1:a");
  const attemptsOf = async (id: string): Promise<any[]> => (await invoke(browser, "task_get", { id: (await stepOf(id)).task })).executions;
  const outcomesOf = async (id: string) => (await attemptsOf(id)).map((e: any) => e.outcome);
  const waiting = (id: string) => until("the step to wait for its retry", 60000, async () => (await nodeOf(id))?.state === "retry");
  const retriedRows = async (): Promise<any[]> => (await call(browser, "host_audit_list", { args: { kind: "wfrun.retried" } })).rows;
  const openStep = async (id: string) => {
    await showRun(id);
    await toDiagram();
    await click(browser, node("s1:a"));
  };

  it("a step that fails once waits and reads Chờ thử lại with the time left, then is tried again in the same folder and passes (run canvas AC39, AC41, AC43, AC47, AC52, AC72)", async function () {
    await open();
    await useVietnamese(browser);
    if (!(await offersRetry())) this.skip();
    await hostSpeaksVietnamese();
    const { repo, run } = await retryRun("flow-once", failsFirst(1), { extra: 2, wait: 45 });

    await waiting(run.id);
    const held = await nodeOf(run.id);
    expect([held.retry.attempt, held.retry.after, held.retry.wait, held.max]).to.deep.equal([2, "failed", 45, 3]);
    expect([(await flowOf(run.id)).state, (await stepOf(run.id)).state]).to.deep.equal(["running", "running"]);
    expect(await outcomesOf(run.id)).to.deep.equal(["failed"]);
    await openStep(run.id);
    await shows(node("s1:a"), "Chờ thử lại");
    expect(await textOf(browser, node("s1:a")))
      .to.match(/còn \d\d:\d\d/)
      .and.match(/Lần \d\/3/);
    await shows(panel, "Tự thử lại lần 2 sau khi hỏng");

    await untilFlow("the run to be done", run.id, (r) => r.state === "done");
    expect(await outcomesOf(run.id)).to.deep.equal(["failed", "succeeded"]);
    // the second attempt found the line the first one wrote, and added its own
    expect(readFileSync(join(repo, "tried.txt"), "utf8").trim().split("\n")).to.have.length(2);
    const rows = await retriedRows();
    expect(rows).to.have.length(1);
    expect(JSON.stringify(rows)).to.include(`${run.id}:s1:a`);
    await shows(node("s1:a"), "Lần 2/3");
    await shows(panel, "$0.50");
  });

  it("a step that keeps failing is tried as often as its policy says, then reads Hỏng, the run fails and the next stage does not start (run canvas AC42, AC47)", async function () {
    await open();
    await useVietnamese(browser);
    if (!(await offersRetry())) this.skip();
    const { run } = await retryRun("flow-used-up", alwaysFails, { extra: 2, wait: 0 });
    await untilFlow("the run to fail", run.id, (r) => r.state === "failed");
    expect((await flowOf(run.id)).stages.map((s: any) => s.state)).to.deep.equal(["failed", "skipped"]);
    expect(await outcomesOf(run.id)).to.deep.equal(["failed", "failed", "failed"]);
    expect((await nodeOf(run.id)).state).to.equal("failed");
    expect(await retriedRows()).to.have.length(2);
    await showRun(run.id);
    await toDiagram();
    await shows(node("s1:a"), "Hỏng");
  });

  it("Dừng cancels a waiting retry; with automatic work stopped, a run started by hand keeps its retry and it starts (run canvas AC44)", async function () {
    await open();
    await useVietnamese(browser);
    if (!(await offersRetry())) this.skip();
    const cut = (await retryRun("flow-cancel", alwaysFails, { extra: 1, wait: 600 })).run;
    await waiting(cut.id);
    await invoke(browser, "wfrun_cancel", { id: cut.id });
    await untilFlow("the run to be cancelled", cut.id, (r) => r.state === "cancelled");
    expect((await stepOf(cut.id)).retry, "the wait is cleared").to.equal(undefined);
    expect((await nodeOf(cut.id)).state).to.not.equal("retry");
    expect(await outcomesOf(cut.id)).to.deep.equal(["failed"]);

    const kept = (await retryRun("flow-switch", failsFirst(1), { extra: 1, wait: 30 })).run;
    await waiting(kept.id);
    await call(browser, "automatic_stop", {});
    expect((await nodeOf(kept.id)).state, "still waiting after the stop").to.equal("retry");
    expect(await outcomesOf(kept.id)).to.deep.equal(["failed"]);
    await untilFlow("the retry to start and pass", kept.id, (r) => r.state === "done");
    expect(await outcomesOf(kept.id)).to.deep.equal(["failed", "succeeded"]);
  });

  it("a host stopped while a retry waits: the run fails as restarted, and Chạy tiếp gives the step its retry again (run canvas AC50)", async function () {
    await open();
    await useVietnamese(browser);
    if (!(await offersRetry())) this.skip();
    const { run } = await retryRun("flow-restart", failsFirst(2), { extra: 1, wait: 30 });
    await waiting(run.id);
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect(hostInfo()?.pid).to.not.equal(old);
    await untilFlow("the run to fail", run.id, (r) => r.state === "failed");
    const after = await flowOf(run.id);
    expect(after.stages.map((s: any) => [s.state, s.steps[0].note])).to.deep.equal([
      ["failed", "the host restarted"],
      ["skipped", "the host restarted"],
    ]);
    expect(after.stages[0].steps[0].retry).to.equal(undefined);
    // the attempt had ended by itself before the host went: it is not a lost one
    expect(await outcomesOf(run.id)).to.deep.equal(["failed"]);

    // the step fails once more, and has its one retry again: without a new count this would end the run. The numbers go on: 3 of 3.
    await invoke(browser, "wfrun_resume", { id: run.id });
    await waiting(run.id);
    const again = await nodeOf(run.id);
    expect([again.retry.attempt, again.max]).to.deep.equal([3, 3]);
    await untilFlow("the run to be done", run.id, (r) => r.state === "done");
    expect(await outcomesOf(run.id)).to.deep.equal(["failed", "failed", "succeeded"]);
  });

  it("an attempt whose end is not confirmed is not tried again, and the page says why (run canvas AC70)", async function () {
    await open();
    await useVietnamese(browser);
    if (!(await offersRetry())) this.skip();
    await hostSpeaksVietnamese();
    const unsure = (answer: object) => JSON.stringify([{ event: "gone", ...answer }, started, FAILS]);
    const runs = [
      { why: NOT_SURE, run: (await retryRun("flow-unsure", unsure({ answer: "notsure" }), { extra: 2, wait: 0 })).run },
      { why: LEFT_RUNNING, run: (await retryRun("flow-left", unsure({ answer: "other", n: 4711 }), { extra: 2, wait: 0 })).run },
    ];
    // the host asks for up to 60 s after the retry was due
    for (const { run } of runs) await untilFlow("the run to fail", run.id, (r) => r.state === "failed");
    for (const { run, why } of runs) {
      expect(await outcomesOf(run.id), why).to.deep.equal(["failed"]);
      expect((await nodeOf(run.id)).state).to.equal("failed");
      await openStep(run.id);
      await shows(node("s1:a"), "Hỏng");
      await shows(panel, why);
    }
    expect(await retriedRows()).to.have.length(0);
  });

  it("a policy that is stored on a host which then cannot confirm ends is not acted on: one attempt and no wait (run canvas AC70)", async function () {
    // the driver of the other systems starts the app, so the switch reaches a host only here
    if (!mac) this.skip();
    await open();
    const repo = tempRepo("flow-stored");
    expect((await putRetry("flow-stored", alwaysFails, { extra: 2, wait: 0 })).err).to.equal(undefined);
    await closeApp(browser);
    browser = null;
    await stopHost();
    process.env[NO_RETRIES] = "1";
    await open();
    expect(await offersRetry()).to.equal(false);
    const run = await runFlow(repo, "flow-stored");
    await untilFlow("the run to fail", run.id, (r) => r.state === "failed");
    expect(await outcomesOf(run.id)).to.deep.equal(["failed"]);
    expect((await stepOf(run.id)).retry).to.equal(undefined);
    expect((await nodeOf(run.id)).state).to.equal("failed");
    expect(await retriedRows()).to.have.length(0);
  });

  it("a host that cannot confirm the end of an attempt saves no retry policy, and the editor says why (run canvas AC70)", async function () {
    if (mac) process.env[NO_RETRIES] = "1";
    await open();
    await useVietnamese(browser);
    if (await offersRetry()) this.skip();
    await until("the host to refuse the policy in Vietnamese", 30000, async () =>
      (await putRetry("flow-none", alwaysFails, { extra: 1, wait: 0 })).err?.message.includes(NOT_OFFERED),
    );
    expect((await call(browser, "host_workflow_look", { args: { id: "flow-none" } })).state).to.equal("absent");

    const framework = {
      version: 1,
      roles: [{ id: "dev", name: "Dev", instruction: "You are Dev." }],
      workflows: [{ id: "flow-editor", name: "flow-editor", description: "", stages: [stage("s1", [])] }],
      bindings: [],
    };
    await invoke(browser, "framework_save", { json: JSON.stringify(framework) });
    await useVietnamese(browser);
    await click(browser, named("button", "Cài đặt"));
    await click(browser, `${labelled("Mục cài đặt")}//button[starts-with(normalize-space(.), "Framework")]`);
    await click(browser, `${labelled("Phần của Framework")}//button[starts-with(normalize-space(.), "Quy trình")]`);
    await shows("//body", "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng.");
  });
});
