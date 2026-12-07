/**
 * P8 phase-end QA on the real app (docs/qa-p8.html, IKE-218): a real Claude (haiku only), the real git and gh, the QA sandbox repo.
 * Not a CI test: it is outside `e2e-real/*.spec.ts`, so the manual workflow (no Claude there) never runs it. Run one test at a time with
 * `scripts`-free `npx mocha --no-config --node-option experimental-strip-types --exit --timeout 900000 e2e-real/qa/p8.qa.ts --grep <name>`,
 * with APP_BINARY_PATH set and the developer's ~/.iketerm-dev moved aside (IKETERM_E2E_RESET=1).
 */
import { expect } from "chai";
import { execFileSync, spawn } from "child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { linearListRequest } from "../../src/lib/linear.ts";
import { alive, button, clickAndQuit, closeApp, events, hostInfo, invoke, openApp, printed, reset, stopHost, until } from "../session.ts";

const SANDBOX = "https://github.com/hakienit/iketerm-qa-sandbox.git";
const HAIKU = "claude-haiku-5-5";
const SHOTS = process.env.QA_SHOTS ?? "/tmp/iketerm-qa-shots";
const stamp = Math.floor(Date.now() / 1000);
const work = join(process.env.QA_WORK ?? "/tmp", `iketerm-qa-p8-${stamp}`);

const REPO = "hakienit/iketerm-qa-sandbox";
const sh = (cmd: string, args: string[], cwd = work) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

describe("P8 QA on the real app", function () {
  this.timeout(900000);
  let browser: any;
  const cleanup: (() => unknown)[] = [];

  before(() => mkdirSync(SHOTS, { recursive: true }));
  beforeEach(async () => {
    browser = null;
    await reset();
    rmSync(work, { recursive: true, force: true });
    execFileSync("git", ["clone", "-q", SANDBOX, work]);
    sh("git", ["config", "user.name", "ikeTerm QA"]);
    sh("git", ["config", "user.email", "qa@iketerm.invalid"]);
  });
  afterEach(async function () {
    if (this.currentTest?.state === "failed")
      for (const e of events().filter((e) => /^(monitor|webhook|host|wfrun)\./.test(e.type)))
        console.log("event", e.type, JSON.stringify(e.data).slice(0, 400));
    for (const f of cleanup.splice(0).reverse()) {
      try {
        await f();
      } catch (e) {
        console.error("cleanup:", e);
      }
    }
    if (browser) await closeApp(browser);
    await stopHost();
  });

  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  const shot = (name: string) => browser.saveScreenshot(join(SHOTS, `${name}.png`));
  /** The Monitor panel, outlined for a screenshot. */
  const shotPanel = async (name: string) => {
    await browser.execute(() => {
      const b = [...document.querySelectorAll("button")].find(
        (x) => x.getAttribute("aria-label")?.startsWith("Monitor") || x.textContent?.trim() === "Monitor",
      );
      b?.click();
    });
    await browser.pause(1500);
    await shot(name);
  };
  const clickText = async (text: string) => {
    const el = await browser.$(`//button[normalize-space(.)="${text}"] | //*[@role="tab" and normalize-space(.)="${text}"]`);
    await el.waitForExist({ timeout: 10000 });
    await browser.execute((b: HTMLElement) => b.click(), el);
  };

  it("items 1 and 5: a haiku task edits a file; its run and cost show in the timeline; its changes are reviewed and become a pull request", async () => {
    await open();
    const task = await invoke(browser, "task_create", { title: `QA P8 ${stamp}`, prompt: "Append one line to README.md", cwd: work });
    const ex = await invoke(browser, "execution_run", {
      task: task.id,
      runtime: "claude",
      model: HAIKU,
      prompt: `Append exactly this line at the end of README.md: "QA P8 ${stamp}". Change nothing else, run no commands.`,
      permissions: { mode: "acceptEdits", deny: ["Bash"] },
      limits: { maxTurns: 6, maxSeconds: 240 },
      cwd: work,
    });
    console.log("execution", ex.id, ex.runtime, ex.model ?? "(model not said)");
    const done = await until("the run to end", 300000, async () => {
      const t = await invoke(browser, "task_get", { id: task.id });
      return ["succeeded", "failed", "cancelled"].includes(t.task.observed) ? t : null;
    });
    const e = done.executions[0];
    console.log("ended", done.task.observed, "cost", e.costUsd, "turns", e.turns, "outcome", e.outcome, "model", e.model);
    expect(done.task.observed).to.equal("succeeded");
    expect(e.costUsd).to.be.greaterThan(0);
    expect(readFileSync(join(work, "README.md"), "utf8")).to.include(`QA P8 ${stamp}`);
    // the host's log has the task and its run, and the timeline shows them with the cost
    const types = events().map((x) => x.type);
    expect(types).to.include.members(["task.created", "execution.started", "execution.exited"]);
    await clickText("Agents");
    await browser.pause(800);
    await clickText("Dòng thời gian").catch(() => clickText("Timeline"));
    await browser.pause(1500);
    const page = await browser.execute(() => document.body.innerText);
    await shot("01-timeline");
    expect(page).to.include(`QA P8 ${stamp}`);
    expect(page).to.match(/\$0\.\d{2,4}/);

    // item 5: the review of the task's folder, then the pull request from it
    const r = await invoke(browser, "host_review_read", { task: task.id, base: null });
    console.log(
      "review",
      r.branch,
      r.base,
      r.onBase,
      r.forge,
      r.files.map((f: any) => `${f.status} ${f.path}`),
    );
    expect([r.branch, r.base, r.onBase, r.forge]).to.deep.equal(["main", "origin/main", true, "github"]);
    expect(r.files.map((f: any) => f.path)).to.deep.equal(["README.md"]);
    const diff = await invoke(browser, "host_review_diff", { task: task.id, base: r.base, file: "README.md" });
    expect(diff).to.include(`+QA P8 ${stamp}`);
    const branch = `qa/p8-${stamp}`;
    const made = await invoke(browser, "host_review_pr_create", {
      task: task.id,
      stamp: r.stamp,
      base: r.base,
      branch,
      title: `QA P8 ${stamp}: a haiku task's change`,
      body: "Made by the P8 QA run on the real app; closed at its end.",
    });
    console.log("pull request", made.url);
    cleanup.push(() => sh("gh", ["pr", "close", made.url, "--delete-branch"]));
    expect(made.branch).to.equal(branch);
    expect(made.url).to.include("/pull/");
    expect(sh("git", ["symbolic-ref", "--short", "HEAD"])).to.equal(branch);
    expect(sh("git", ["log", "-1", "--format=%s"])).to.equal(`QA P8 ${stamp}: a haiku task's change`);
    expect(events().some((x) => x.type === "review.pr_created" && x.data?.url === made.url)).to.equal(true);
  });

  /** A one-stage workflow whose one step only reads and answers, for what a monitor proposes or its rule starts. */
  const giveFlow = () =>
    invoke(browser, "framework_import", {
      import: {
        roles: [{ id: "qa", name: "QA", instruction: "You are a careful reader." }],
        workflows: [
          {
            id: "qa-read",
            name: "QA read",
            description: "",
            stages: [
              {
                id: "s1",
                name: "Read",
                arrangement: "sequence",
                mode: "auto",
                steps: [{ id: "a", role: "qa", task: "Read the issue named in the task and reply with one sentence. Change no file." }],
                fixLoop: null,
                gate: "",
              },
            ],
          },
        ],
      },
    });
  /** What the form builds for a GitHub issue monitor (monitor.ts): the open issues assigned to me. */
  const issueMonitor = (more: object = {}) => ({
    id: "",
    name: `QA issues ${stamp}`,
    repo: work,
    on: true,
    everySec: 60,
    kind: "issue",
    tool: "github",
    params: { events: "new,status,comment" },
    jiraHost: null,
    requests: [
      {
        argv: ["gh", "issue", "list", "--assignee", "@me", "--state", "open", "--limit", "100", "--json", "number,title,url,labels,comments,author"],
        stdin: null,
        secret: null,
      },
    ],
    workflow: "qa-read",
    prompt: "{{events}}",
    rule: null,
    ...more,
  });
  const issue = (title: string) => {
    const url = sh("gh", ["issue", "create", "-R", REPO, "--title", title, "--body", "Made by the P8 QA run; closed at its end.", "--assignee", "@me"]);
    cleanup.push(() => sh("gh", ["issue", "close", url, "-R", REPO]));
    console.log("issue", url);
    return url;
  };
  /** The models of the assistant messages of a Claude session, from its transcript under ~/.claude/projects. */
  const answeredBy = (session: string): string[] => {
    const root = join(homedir(), ".claude", "projects");
    const file = readdirSync(root)
      .map((d) => join(root, d, `${session}.jsonl`))
      .find((f) => existsSync(f));
    if (!file) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((l) => l.type === "assistant" && l.message?.model)
      .map((l) => l.message.model);
  };
  const count = (type: string, monitor: string) => events().filter((e) => e.type === type && e.data?.monitor === monitor).length;

  it("items 2 and 3: a host monitor proposes with the app closed, then its approved rule starts a haiku run once an hour", async () => {
    await open();
    await giveFlow();
    const m = await invoke(browser, "host_monitor_save", { monitor: issueMonitor() });
    console.log("monitor", m.id);
    await until("the baseline run", 90000, () => count("monitor.ran", m.id) >= 1);
    expect(events().find((e) => e.type === "monitor.ran" && e.data?.monitor === m.id)?.data.baseline).to.equal(true);

    // the app closes, the host keeps the monitor running
    const host = hostInfo()!.pid;
    // with no terminal running the app quits at once; with one it asks first
    await invoke(browser, "quit_request").catch(() => {});
    const asked = await browser
      .$('//*[@role="dialog"]')
      .then((d: any) => d.waitForDisplayed({ timeout: 4000 }))
      .catch(() => false);
    if (asked) await clickAndQuit(browser, button("Giữ chạy nền", "Keep running"));
    await closeApp(browser);
    browser = null;
    expect(alive(host), "the host outlives the app").to.equal(true);
    const a = issue(`QA P8 ${stamp} A`);
    await until("a proposal for the new issue", 150000, () => count("monitor.proposed", m.id) >= 1);

    await open();
    expect(hostInfo()!.pid, "the same host").to.equal(host);
    const pending = await invoke(browser, "api_request_list", { state: "pending" });
    const mine = pending.filter((r: any) => JSON.stringify(r).includes(a));
    console.log("pending", pending.length, "for the issue", mine.length);
    expect(mine.length).to.equal(1);
    const card = (await invoke(browser, "host_monitor_list"))[0];
    expect([card.lastRun != null, card.lastError ?? null]).to.deep.equal([true, null]);

    // item 3: a rule that starts the run itself, approved as the monitor is; haiku on the wire, as the form has no model field
    const sb = await invoke(browser, "sandbox_get");
    console.log("sandbox", JSON.stringify(sb));
    const rule = {
      perHour: 1,
      permissions: { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] },
      limits: { maxTurns: 6, maxSeconds: 300 },
      model: HAIKU,
    };
    await invoke(browser, "host_monitor_save", { monitor: { ...card, rule } });
    const approved = await invoke(browser, "host_monitor_rule_approve", { id: m.id });
    expect(approved.ruleOn).to.equal(true);
    await shotPanel("02-host-monitor-card");
    issue(`QA P8 ${stamp} B`);
    await until("the rule to start a run", 150000, () => count("monitor.started", m.id) >= 1 || count("monitor.queued", m.id) >= 1);
    const queuedFirst = events().find((e) => e.type === "monitor.queued" && e.data?.monitor === m.id);
    expect(queuedFirst, `queued instead: ${queuedFirst?.data?.reason}`).to.equal(undefined);
    const runId = events().find((e) => e.type === "monitor.started" && e.data?.monitor === m.id)!.data.run;
    cleanup.push(() => console.log("run left as is", runId));
    const run = await until("the run to end", 360000, async () => {
      const r = await invoke(browser, "wfrun_get", { id: runId });
      return r.endedAt ? r : null;
    }).catch(async (e) => {
      await invoke(browser, "wfrun_cancel", { id: runId }).catch(() => {});
      throw e;
    });
    console.log("run", JSON.stringify(run).slice(0, 1500));
    expect(run.settings?.model).to.equal(HAIKU);
    // the model each step's Claude answered with, from its own transcript
    const stepTasks: string[] = run.stages.flatMap((g: any) => g.steps.map((x: any) => x.task)).filter(Boolean);
    const sessions: string[] = [];
    for (const id of stepTasks) for (const e of (await invoke(browser, "task_get", { id })).executions) sessions.push(e.claudeSession ?? e.runtimeSession);
    const models = sessions.flatMap((id: string) => answeredBy(id));
    console.log("sessions", sessions, "models", [...new Set(models)]);
    expect(models.length).to.be.greaterThan(0);
    expect([...new Set(models)]).to.deep.equal([HAIKU]);

    // a second change in the same hour waits in the queue
    issue(`QA P8 ${stamp} C`);
    await until("the second change to be queued", 150000, () => count("monitor.queued", m.id) >= 1);
    const q = events().find((e) => e.type === "monitor.queued" && e.data?.monitor === m.id)!;
    console.log("queued", q.data.reason);
    expect(q.data.reason).to.include("in the last hour");
  });

  const gh = (args: string[], input?: object) =>
    execFileSync("gh", args, { cwd: work, encoding: "utf8", input: input ? JSON.stringify(input) : undefined, stdio: ["pipe", "pipe", "pipe"] }).trim();
  // a delivery id is past 2^53: it is read from its own text (gh's --jq rounds it too)
  const deliveries = (hook: number) =>
    JSON.parse(gh(["api", `repos/${REPO}/hooks/${hook}/deliveries`]), (k: string, v: unknown, ctx?: { source?: string }) =>
      k === "id" && ctx?.source ? ctx.source : v,
    ) as { id: string; event: string; status_code: number; redelivery: boolean }[];

  it("items 6 and 7: GitHub's signed webhook, through an ngrok tunnel, wakes the monitor; one signed with another secret is refused", async () => {
    await open();
    await giveFlow();
    const m = await invoke(browser, "host_monitor_save", { monitor: issueMonitor({ everySec: 3600, webhook: "github" }) });
    expect([m.webhook, m.webhookPort, m.webhookSecret]).to.deep.equal(["github", 47824, false]);
    const secret: string = await invoke(browser, "host_monitor_webhook_secret", { id: m.id, value: null });
    expect(secret).to.match(/^[0-9a-f]{48}$/);
    await until("the baseline run", 90000, () => count("monitor.ran", m.id) >= 1);

    // ngrok stands in for Funnel: it proves GitHub's side, not Funnel's
    const tunnel = spawn("ngrok", ["http", "47824", "--log", "stdout"], { stdio: "ignore" });
    cleanup.push(() => tunnel.kill());
    const pub: string = await until("the tunnel", 30000, async () => {
      const r = await fetch("http://127.0.0.1:4040/api/tunnels");
      return (await r.json()).tunnels?.find((t: any) => t.public_url?.startsWith("https://"))?.public_url;
    });
    const hook = JSON.parse(
      gh(["api", "--method", "POST", `repos/${REPO}/hooks`, "--input", "-"], {
        name: "web",
        active: true,
        events: ["issues"],
        config: { url: `${pub}/webhook/${m.id}`, content_type: "json", secret, insecure_ssl: "0" },
      }),
    ).id as number;
    cleanup.push(() => {
      gh(["api", "--method", "DELETE", `repos/${REPO}/hooks/${hook}`]);
      console.log("hooks left", gh(["api", `repos/${REPO}/hooks`, "--jq", "length"]));
    });
    // GitHub pings a new hook: signed, so it is taken
    await until("the ping to be taken", 60000, async () => (await invoke(browser, "host_monitor_list"))[0].webhookAt);
    const ping = await until("GitHub to record the ping", 60000, () => deliveries(hook).find((d) => d.event === "ping"));
    console.log("ping delivery", ping.status_code);
    expect(ping.status_code).to.equal(200);

    // an issue: the monitor runs within the floor of 30 s, not in an hour
    await until("the ping's own woken run", 60000, () => count("monitor.woken", m.id) >= 1 && count("monitor.ran", m.id) >= 2);
    const ran = count("monitor.ran", m.id);
    const at = Date.now();
    const url = issue(`QA P8 ${stamp} webhook`);
    await until("a woken run that proposes the issue", 120000, () => count("monitor.woken", m.id) >= 2 && count("monitor.ran", m.id) > ran);
    console.log("woken and ran after", Math.round((Date.now() - at) / 1000), "s");
    await until("the proposal", 30000, async () =>
      (await invoke(browser, "api_request_list", { state: "pending" })).some((r: any) => JSON.stringify(r).includes(url)),
    );
    const issues = await until("GitHub to record the issue delivery", 60000, () => deliveries(hook).find((d) => d.event === "issues"));
    expect(issues.status_code).to.equal(200);

    // item 7: GitHub now signs with another secret; a redelivery is refused and counted, and wakes nothing
    gh(["api", "--method", "PATCH", `repos/${REPO}/hooks/${hook}/config`, "--input", "-"], {
      url: `${pub}/webhook/${m.id}`,
      content_type: "json",
      secret: "not-the-secret-0000",
      insecure_ssl: "0",
    });
    const woken = count("monitor.woken", m.id);
    gh(["api", "--method", "POST", `repos/${REPO}/hooks/${hook}/deliveries/${issues.id}/attempts`]);
    const again = await until("the redelivery", 90000, () => deliveries(hook).find((d) => d.redelivery));
    console.log("redelivery", again.status_code);
    expect(again.status_code).to.equal(401);
    const card = (await invoke(browser, "host_monitor_list"))[0];
    expect(card.webhookRefused).to.equal(1);
    await browser.pause(6000);
    expect(count("monitor.woken", m.id)).to.equal(woken);
    await shotPanel("03-webhook-card");
  });

  it("IKE-219: a fresh debug app's first Claude tab runs with the system account, not the installed app's profile", async () => {
    await open();
    await browser.pause(4000);
    const text = await printed(browser);
    console.log("first tab:", text.slice(0, 200).replace(/\s+/g, " "));
    expect(text).to.not.include("no such Claude account");
    expect(text).to.not.include("Không có tài khoản Claude này");
    expect(JSON.parse(readFileSync(join(homedir(), ".iketerm-dev", "config.json"), "utf8")).claudeAccount).to.equal(undefined);
  });

  /** One call to Linear with the user's key, which is never printed or written anywhere but the test host's secrets file. */
  const linear = async (query: string, variables: object = {}) => {
    const r = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: process.env.LINEAR_API_KEY!, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    if (j.errors) throw new Error(`linear: ${JSON.stringify(j.errors).slice(0, 300)}`);
    return j.data;
  };

  it("item 8: Linear's signed webhook, through an ngrok tunnel, wakes a Linear monitor", async () => {
    expect(process.env.LINEAR_API_KEY, "LINEAR_API_KEY").to.be.a("string");
    // the driver logs every command with its arguments at info, the key included
    expect(process.env.WDIO_LOG_LEVEL, "WDIO_LOG_LEVEL").to.equal("warn");
    const me = (await linear('query { viewer { id } teams(filter: { key: { eq: "IKE" } }) { nodes { id } } }')) as any;
    const team = me.teams.nodes[0].id;
    await open();
    await giveFlow();
    await invoke(browser, "secret_set", { name: "linear:api", value: process.env.LINEAR_API_KEY });
    const req = linearListRequest("assigned");
    const m = await invoke(browser, "host_monitor_save", {
      monitor: issueMonitor({
        name: `QA Linear ${stamp}`,
        tool: "linear",
        params: { events: "new,status" },
        requests: [{ argv: req.argv, stdin: req.stdin ?? null, secret: req.secret ?? null }],
        everySec: 3600,
        webhook: "linear",
      }),
    });
    await until("the baseline run", 90000, () => count("monitor.ran", m.id) >= 1);
    const first = events().find((e) => e.type === "monitor.ran" && e.data?.monitor === m.id)!.data;
    console.log("baseline", JSON.stringify(first));
    expect(first.items, "the host read the assigned issues with the key").to.be.greaterThan(0);

    const tunnel = spawn("ngrok", ["http", "47824", "--log", "stdout"], { stdio: "ignore" });
    cleanup.push(() => tunnel.kill());
    const pub: string = await until("the tunnel", 30000, async () => {
      const r = await fetch("http://127.0.0.1:4040/api/tunnels");
      return (await r.json()).tunnels?.find((t: any) => t.public_url?.startsWith("https://"))?.public_url;
    });
    const hook = (
      await linear("mutation($i: WebhookCreateInput!) { webhookCreate(input: $i) { webhook { id secret } } }", {
        i: { url: `${pub}/webhook/${m.id}`, teamId: team, resourceTypes: ["Issue"], label: `ikeTerm QA ${stamp}`, enabled: true },
      })
    ).webhookCreate.webhook;
    cleanup.push(() =>
      linear("mutation($id: String!) { webhookDelete(id: $id) { success } }", { id: hook.id }).then((d: any) =>
        console.log("webhook deleted", d.webhookDelete.success),
      ),
    );
    expect(hook.secret, "Linear made the signing secret").to.be.a("string");
    // what the user pastes into the setup
    await invoke(browser, "host_monitor_webhook_secret", { id: m.id, value: hook.secret });
    expect((await invoke(browser, "host_monitor_list"))[0].webhookSecret).to.equal(true);

    const made = (
      await linear("mutation($i: IssueCreateInput!) { issueCreate(input: $i) { issue { id identifier } } }", {
        i: { teamId: team, assigneeId: me.viewer.id, title: `QA P8 ${stamp}: Linear webhook (deleted at the end)` },
      })
    ).issueCreate.issue;
    cleanup.push(() =>
      linear("mutation($id: String!) { issueDelete(id: $id) { success } }", { id: made.id }).then((d: any) =>
        console.log("issue deleted", d.issueDelete.success),
      ),
    );
    console.log("issue", made.identifier);
    const at = Date.now();
    await until("Linear's delivery to wake the monitor", 120000, () => count("monitor.woken", m.id) >= 1 && count("monitor.ran", m.id) >= 2);
    console.log("woken and ran after", Math.round((Date.now() - at) / 1000), "s");
    await until("the proposal", 30000, async () =>
      (await invoke(browser, "api_request_list", { state: "pending" })).some((r: any) => JSON.stringify(r).includes(made.identifier)),
    );
    const card = (await invoke(browser, "host_monitor_list"))[0];
    console.log("card", card.webhookAt, card.webhookRefused);
    expect([!!card.webhookAt, card.webhookRefused]).to.deep.equal([true, 0]);
  });
});
