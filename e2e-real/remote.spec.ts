import { expect } from "chai";
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { closeApp, dataDir, invoke, openApp, reset, stopHost, until } from "./session.ts";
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
