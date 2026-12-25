import { expect } from "chai";
import { createHmac } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { closeApp, dataDir, events, invoke, openApp, reset, stopHost, until } from "./session.ts";
import { click, exists, named, reloadPage, textOf } from "./v2.ts";

/**
 * Monitors on the host seen from the real app (Phase 8, docs/monitor-host-spec.md and docs/webhook-spec.md; IKE-229). The fetch is node
 * reading a file, so it runs the same on macOS, Windows and Linux, and nothing outside the machine is asked. Commands go through the
 * webview's own IPC, as in `workflows.spec.ts`.
 */
describe("ikeTerm monitors on the host in the real app", function () {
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

  const repo = join(homedir(), "ikt-e2e-monitor");
  const feed = join(repo, "feed.json");
  const issues = (list: object[]) => writeFileSync(feed, JSON.stringify(list));
  const give = () =>
    invoke(browser, "framework_import", {
      import: {
        roles: [{ id: "qa", name: "QA", instruction: "You test." }],
        workflows: [
          {
            id: "wf-fix",
            name: "Fix",
            description: "",
            stages: [
              { id: "s1", name: "S1", arrangement: "sequence", mode: "auto", steps: [{ id: "a", role: "qa", task: "{{task}}" }], fixLoop: null, gate: "" },
            ],
          },
        ],
      },
    });
  const monitor = (more: object = {}) => ({
    name: "Feed",
    repo,
    on: false,
    everySec: 3600,
    kind: "custom",
    tool: "shell",
    requests: [{ argv: ["node", "-e", "process.stdout.write(require('fs').readFileSync(process.argv[1]))", feed] }],
    workflow: "wf-fix",
    prompt: "{{count}} from {{monitor}}\n{{events}}",
    ...more,
  });
  const list = (): Promise<any[]> => invoke(browser, "host_monitor_list");
  const pending = async (id: string): Promise<any[]> =>
    ((await invoke(browser, "api_request_list", { state: "pending" })) as any[]).filter((r) => r.tokenId === `monitor:${id}`);

  it("a monitor on the host takes its first fetch as the baseline, then puts each change in the queue once", async () => {
    mkdirSync(repo, { recursive: true });
    issues([{ id: "A", state: "open", title: "Alpha" }]);
    await open();
    await give();
    const saved: any = await invoke(browser, "host_monitor_save", { monitor: monitor() });
    expect(saved.id).to.match(/^hm-/);
    await invoke(browser, "host_monitor_run", { id: saved.id });
    await until("the baseline run", 30000, async () => (await list())[0]?.lastRun);
    expect(await pending(saved.id)).to.have.length(0, "the first run is a baseline");

    issues([
      { id: "A", state: "closed", title: "Alpha" },
      { id: "B", state: "open", title: "Beta" },
    ]);
    await invoke(browser, "host_monitor_run", { id: saved.id });
    const queued = await until("two changes in the queue", 30000, async () => {
      const p = await pending(saved.id);
      return p.length === 2 ? p : null;
    });
    expect(queued.every((r) => r.kind === "run" && r.body.workflow === "wf-fix")).to.equal(true);
    expect(queued.map((r) => r.body.task).join("\n")).to.include("<monitor-event>");
    await invoke(browser, "host_monitor_run", { id: saved.id });
    await until("the third run", 30000, () => events().filter((e) => e.type === "monitor.ran" && e.data.monitor === saved.id).length >= 3);
    expect(await pending(saved.id)).to.have.length(2, "nothing changed: nothing more");

    // a fetch that fails says why on the monitor and keeps what was seen
    writeFileSync(feed, "not json");
    await invoke(browser, "host_monitor_run", { id: saved.id });
    await until("the error on the monitor", 30000, async () => (await list())[0]?.lastError);

    await invoke(browser, "host_monitor_delete", { id: saved.id });
    expect(await pending(saved.id)).to.have.length(0, "deleting it rejects what it proposed");
  });

  it("a webhook signed with the monitor's secret wakes it, and a wrong signature or an unknown monitor gets the same refusal", async () => {
    mkdirSync(repo, { recursive: true });
    issues([]);
    await open();
    await give();
    const saved: any = await invoke(browser, "host_monitor_save", { monitor: monitor({ on: true, webhook: "github" }) });
    expect(saved.webhookPort, "the host listens").to.be.a("number");
    const secret: string = await invoke(browser, "host_monitor_webhook_secret", { id: saved.id, value: null });
    expect(secret, "a secret made by the host is given back once").to.be.a("string").and.have.length.above(15);
    const post = async (path: string, body: string, sig: string) =>
      (await fetch(`http://127.0.0.1:${saved.webhookPort}${path}`, { method: "POST", headers: { "X-Hub-Signature-256": sig }, body })).status;
    const sign = (body: string) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
    const path = `/webhook/${saved.id}`;

    expect(await post(path, "{}", "sha256=00")).to.equal(401);
    expect(await post("/webhook/hm-nope", "{}", sign("{}"))).to.equal(401, "an unknown monitor reads the same");
    let shown = (await list())[0];
    expect([shown.webhookRefused, shown.webhookAt ?? null]).to.deep.equal([1, null], "a refusal naming another monitor is not counted here");
    await until("the refusal in the log", 10000, () => events().some((e) => e.type === "webhook.refused"));

    const body = JSON.stringify({ action: "opened" });
    expect(await post(path, body, sign(body))).to.equal(200);
    await until("woken and run", 30000, () => events().some((e) => e.type === "monitor.woken" && e.data.monitor === saved.id));
    shown = (await list())[0];
    expect(shown.webhookAt, "the time of the last signed call").to.be.a("string");
    expect(JSON.stringify(events())).to.not.include(secret, "the secret is never in the log");

    await invoke(browser, "host_monitor_delete", { id: saved.id });
  });

  it("in English, a monitor whose command prints no JSON says it cannot read the output (IKE-368 AC14)", async () => {
    mkdirSync(repo, { recursive: true });
    await open();
    // the language is the webview's and outlives this spec: put back what was there
    const before: string | null = await browser.execute(() => localStorage.getItem("iketerm.lang"));
    try {
      await browser.execute(() => localStorage.setItem("iketerm.lang", "en"));
      await reloadPage(browser);
      await until("the host to hold English", 20000, () => readFileSync(join(dataDir, "host.lang"), "utf8").trim() === "en");
      await give();
      const saved: any = await invoke(browser, "host_monitor_save", {
        monitor: monitor({ requests: [{ argv: ["node", "-e", "process.stdout.write('no list here')"] }] }),
      });
      await invoke(browser, "host_monitor_run", { id: saved.id });
      const error = await until("the error on the monitor", 30000, async () => (await list())[0]?.lastError);
      expect(error).to.match(/^Cannot read the output: /);
      const hosted = '//*[@data-testid="host-monitors"]';
      // an earlier run may have left the panel open: a second click would close it
      if (!(await exists(browser, hosted))) await click(browser, named("button", "Monitor"));
      await until("the sentence on screen", 60000, async () => (await textOf(browser, hosted).catch(() => "")).includes("Cannot read the output: "));
      await invoke(browser, "host_monitor_delete", { id: saved.id });
    } finally {
      await browser
        .execute((l: string | null) => (l === null ? localStorage.removeItem("iketerm.lang") : localStorage.setItem("iketerm.lang", l)), before)
        .catch(() => {});
    }
  });
});
