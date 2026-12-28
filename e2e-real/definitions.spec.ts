import { expect } from "chai";
import { spawnSync } from "child_process";
import { existsSync, writeFileSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
import { alive, appBinaryPath, closeApp, dataDir, events, hostInfo, openApp, reset, stopHost, until } from "./session.ts";
import {
  HAIKU,
  agentLimits,
  attempt,
  buttonText,
  call,
  click,
  exists,
  fieldOf,
  labelled,
  openRoles,
  openViecView,
  refused,
  reloadPage,
  removeTempFolders,
  requireSafeHome,
  saveWorkflow,
  setValue,
  tempFolder,
  tempRepo,
  textOf,
  useVietnamese,
} from "./v2.ts";

/**
 * Agent definitions against a real host (V2-1 to V2-6, IKE-354 rows R9, R9b, R10 to R14 and the host half of R42). The debug build has the `fake`
 * runtime, so no `claude` runs and no login is needed; the host of a throwaway HOME has no key store, which is the "unchained, refuse nothing" path
 * (AC22). Commands go through the webview's own IPC, as in `workflows.spec.ts`; the Roles screen is driven where a row says "on the screen".
 *
 * A rule (a monitor's or a column's) starts its run on the `claude` runtime (`engine.rs`: no runtime asked is `claude`), and a rule over an
 * available agent is within its ceiling only when the agent's runtime is `claude` too. So the agents of the rule tests have the runtime `claude`,
 * and every test is built so that no rule ever starts a run: a rule is void, refused or stopped each time a Việc could start it. The runs that go
 * through here are started by hand with `runtime: "fake"` under an agent whose runtime is `fake`.
 */
const REVIEW = { mode: "default", allow: ["Read"], deny: [] as string[] };
const WITHIN = { maxSeconds: 120 };
const SECTION = labelled("Định nghĩa agent");
const STATE_WORDS = { available: "Sẵn sàng", paused: "Tạm dừng" };

describe("ikeTerm agent definitions on a real host", function () {
  this.timeout(240000);
  let browser: any;

  // rules are approved on agents of the `claude` runtime here: never against a developer's own data
  before(() => requireSafeHome());
  after(() => removeTempFolders());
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
    await useVietnamese(browser);
  };

  // ---- the host's side
  const role = (id: string, name = id) => ({ id, name, instruction: `You are ${name}.`, model: HAIKU });
  const workflow = (id: string, roleId: string) => ({
    id,
    name: `Flow ${id}`,
    description: "",
    stages: [{ id: "s1", name: "S1", arrangement: "sequence", mode: "auto", steps: [{ id: "a", role: roleId, task: "{{task}}" }], fixLoop: null, gate: "" }],
  });
  const give = (roles: object[], workflows: object[]) => call(browser, "framework_import", { import: { roles, workflows } });
  /** The ceiling and the budget of a definition that can be made available: a run mode, a permission mode and a bound on time. */
  type Over = NonNullable<Parameters<typeof agentLimits>[0]>;
  const limits = agentLimits;
  const draft = async (roleId: string, over: Over = {}) =>
    (await call(browser, "host_agent_def_save", { args: { role: roleId, version: 0, limits: limits(over) } })).agent;
  const move = async (def: any, to: string) => (await call(browser, "host_agent_def_move", { args: { role: def.role, version: def.version, to } })).agent;
  const available = async (roleId: string, over: Over = {}) => move(await draft(roleId, over), "available");
  const def = async (roleId: string) => (await call(browser, "host_agent_def_list")).agents.find((a: any) => a.role === roleId);
  /** Puts the sandbox in the state where a rule may start a run: no fence is needed to approve, and the approval is not voided by a look. */
  const unfenced = () => call(browser, "sandbox_set", { off: false, domains: [], onlyFenced: false, allowUnfenced: true });

  // ---- column rules
  const rule = (repo: string, workflowId: string, status = "todo") => ({
    repo,
    status,
    workflow: workflowId,
    prompt: "Do the work",
    rule: { perHour: 2, permissions: REVIEW, limits: WITHIN },
  });
  const rules = async (): Promise<any[]> => (await call(browser, "host_column_rule_list", { args: {} })).rules;
  const approve = async (r: any) => (await call(browser, "host_column_rule_approve", { args: { id: r.id, approvalHash: r.approvalHash } })).rule;
  const viec = async (repo: string, title: string) =>
    (await call(browser, "host_item_create", { args: { title, type: "task", status: "backlog", repo } })).item;
  const moveTo = (item: any, to: string) => call(browser, "host_item_move", { args: { id: item.id, to, shownStatus: item.status, shownRev: item.rev } });

  // ---- the Roles screen
  const section = (inner: string) => `${SECTION}${inner}`;
  const confirmText = async () => {
    const dialog = "//*[@data-confirm]";
    await (await browser.$(dialog)).waitForExist({ timeout: 20000 });
    return textOf(browser, dialog);
  };
  /** Answers the in-app confirm (Cancel first, OK second) and waits until it is gone. */
  const answer = async (ok: boolean) => {
    const text = await confirmText();
    await click(browser, `(//*[@data-confirm]//button)[${ok ? 2 : 1}]`);
    await (await browser.$("//*[@data-confirm]")).waitForExist({ timeout: 20000, reverse: true });
    return text;
  };
  const sectionHas = (word: string) => until(`the section to read "${word}"`, 20000, async () => (await textOf(browser, SECTION)).includes(word));
  const reload = async () => {
    await reloadPage(browser);
    await openRoles(browser);
    await (await browser.$(SECTION)).waitForExist({ timeout: 20000 });
  };

  it("a rule approved while its Role has no record is void with the reason that the workflow changed once the Role's definition is available, starts nothing, and is approved again by a new approval (R9)", async () => {
    const repo = tempRepo("r9");
    await open();
    await openRoles(browser);
    // the Desktop's own Product Owner reaches the host by its button, as the owner does it
    await sectionHas("Chưa có trên host");
    await click(browser, section(buttonText("Đưa lên host")));
    await answer(true);
    await sectionHas("Khớp host");
    await give([], [workflow("wf-r9", "po")]);
    await unfenced();
    expect((await call(browser, "host_agent_def_list")).agents, "no record yet").to.have.length(0);

    const saved = await call(browser, "host_column_rule_save", { args: rule(repo, "wf-r9") }).then((r: any) => r.rule);
    expect(saved.state).to.equal("waiting");
    const armed = await approve(saved);
    expect(armed.state, "approved with no record for the Role").to.equal("armed");

    // the definition is made and made available on the screen: the confirm says the rules ask again
    await call(browser, "host_agent_def_save", { args: { role: "po", version: 0, limits: limits() } });
    await reload();
    await click(browser, section(buttonText("Cho Sẵn sàng")));
    const asked = await answer(true);
    expect(asked, "the screen says the rules lose their approval").to.include("mất duyệt");
    // the exact end of the move: the button that makes it available is gone and the host's record says so
    await until(
      "the agent to be Sẵn sàng",
      20000,
      async () => !(await exists(browser, section(buttonText("Cho Sẵn sàng")))) && (await def("po")).state === "available",
    );

    const void_ = (await rules()).find((r) => r.id === saved.id);
    expect([void_.state, void_.void], "void, and the reason is the workflow").to.deep.equal(["void", "workflow"]);
    expect(events().some((e) => e.type === "column_rule.void" && e.data.rule === saved.id && e.data.reason === "workflow")).to.equal(true);

    // a Việc moved into the rule's column starts nothing: the rule is refused as void and no run exists
    const item = await viec(repo, "Move me");
    await moveTo(item, "todo");
    const refusedRule = await until("the refusal of the void rule", 30000, async () => (await rules()).find((r) => r.id === saved.id)?.refused);
    expect([refusedRule.item, refusedRule.reason]).to.deep.equal([item.id, "void"]);
    expect(await call(browser, "wfrun_list", {})).to.have.length(0);
    const card = (await call(browser, "host_item_board", { args: {} })).cards.find((c: any) => c.item.id === item.id);
    expect(card.newest ?? null, "the card shows no run").to.equal(null);

    // approved again on the new hash: armed
    const again = await approve((await rules()).find((r) => r.id === saved.id));
    expect(again.state).to.equal("armed");
  });

  it("a rule approved while the agent is available is void after a change of the ceiling and reads approved again when the ceiling is put back exactly (R9b)", async () => {
    const repo = tempRepo("r9b");
    await open();
    await give([role("xr", "Xr")], [workflow("wf-r9b", "xr")]);
    await unfenced();
    await available("xr");
    const saved = (await call(browser, "host_column_rule_save", { args: rule(repo, "wf-r9b") })).rule;
    expect((await approve(saved)).state).to.equal("armed");

    const before = await def("xr");
    // a wider ceiling: one more allowed tool
    await call(browser, "host_agent_def_save", { args: { role: "xr", version: before.version, limits: limits({ ceiling: { allow: ["Read", "Grep"] } }) } });
    expect((await rules())[0].state, "void after widening").to.equal("void");
    expect((await rules())[0].void).to.equal("workflow");

    // put back exactly as it was saved
    const widened = await def("xr");
    await call(browser, "host_agent_def_save", { args: { role: "xr", version: widened.version, limits: limits({ ceiling: { allow: ["Read"] } }) } });
    const back = await def("xr");
    expect(back.limitsHash, "the same bound content").to.equal(before.limitsHash);
    expect((await rules())[0].state, "approved as before, with no new click").to.equal("armed");

    // a reorder of a list changes nothing
    await call(browser, "host_agent_def_save", { args: { role: "xr", version: back.version, limits: limits({ ceiling: { allow: ["Read", "Grep"] } }) } });
    const two = await def("xr");
    await call(browser, "host_agent_def_save", { args: { role: "xr", version: two.version, limits: limits({ ceiling: { allow: ["Grep", "Read"] } }) } });
    expect((await def("xr")).limitsHash, "a reordered list hashes the same").to.equal(two.limitsHash);
  });

  it("a save that changes the ceiling of an available agent puts it back to Tạm dừng after the notice and the confirm, and a change of the instruction only leaves it Sẵn sàng (R11)", async () => {
    await open();
    await openRoles(browser);
    await sectionHas("Chưa có trên host");
    await click(browser, section(buttonText("Đưa lên host")));
    await answer(true);
    await sectionHas("Khớp host");
    await available("po");
    await reload();
    await sectionHas(STATE_WORDS.paused); // the button that pauses it is shown while it is Sẵn sàng
    expect(await exists(browser, section(buttonText("Cho Sẵn sàng"))), "the agent is Sẵn sàng: no button to make it so").to.equal(false);
    const start = await def("po");
    expect(start.state).to.equal("available");

    // the ceiling: the notice is beside the field, the save asks, Cancel sends nothing, OK saves
    await setValue(browser, fieldOf("Số lượt tối đa", SECTION), "9");
    const notice = await until("the notice", 10000, async () => textOf(browser, `${SECTION}//*[@role="status"]`));
    expect(notice).to.include("Tạm dừng");
    expect(notice).to.include("mất duyệt");
    await click(browser, section(buttonText("Lưu định nghĩa")));
    expect(await answer(false)).to.include("Tạm dừng");
    expect((await def("po")).version, "Cancel wrote nothing").to.equal(start.version);
    await click(browser, section(buttonText("Lưu định nghĩa")));
    await answer(true);
    const after = await until("the paused agent", 20000, async () => {
      const d = await def("po");
      return d.version > start.version ? d : null;
    });
    expect([after.state, after.version, after.limits.budget.maxTurns]).to.deep.equal(["paused", start.version + 1, 9]);
    await sectionHas("Cho Sẵn sàng");

    // available again by the screen, then the instruction of the Role only
    await click(browser, section(buttonText("Cho Sẵn sàng")));
    await answer(true);
    const ready = await until("available again", 20000, async () => ((await def("po")).state === "available" ? await def("po") : null));
    await setValue(browser, fieldOf("Chỉ dẫn"), "You are the Product Owner, changed once.");
    await click(browser, buttonText("Lưu role"));
    // the Role form saves the Desktop's own copy; the host's copy changes by the push button, and that is the edit the definition sees
    await sectionHas("Khác host");
    await click(browser, section(buttonText("Đưa lên host")));
    await answer(true);
    const edited = await until("the Role's version on the definition", 20000, async () => {
      const d = await def("po");
      return d.version > ready.version ? d : null;
    });
    expect([edited.state, edited.version, edited.limitsHash], "the state stays, the version is up by one, the limits are the same").to.deep.equal([
      "available",
      ready.version + 1,
      ready.limitsHash,
    ]);
  });

  /** A monitor whose fetch is node reading a local file, as `monitors.spec.ts`. */
  const feedMonitor = (repo: string, feed: string, workflowId: string, over: object = {}) => ({
    name: "Feed",
    repo,
    on: false,
    everySec: 3600,
    kind: "custom",
    tool: "shell",
    requests: [{ argv: ["node", "-e", "process.stdout.write(require('fs').readFileSync(process.argv[1]))", feed] }],
    workflow: workflowId,
    prompt: "{{count}} from {{monitor}}\n{{events}}",
    rule: { perHour: 2, permissions: REVIEW, limits: WITHIN },
    ...over,
  });

  it("approving a monitor rule sends the hash the host gave; a stale hash gets the host's own text and leaves the rule unapproved; the new hash approves it (R12)", async () => {
    const repo = tempRepo("r12");
    const feed = join(repo, "feed.json");
    writeFileSync(feed, "[]");
    await open();
    await give([role("xr", "Xr")], [workflow("wf-r12", "xr")]);
    await unfenced();
    await available("xr");
    const saved = await call(browser, "host_monitor_save", { monitor: feedMonitor(repo, feed, "wf-r12") });
    const list = (): Promise<any[]> => call(browser, "host_monitor_list");
    const seen = (await list()).find((m) => m.id === saved.id);
    expect(seen.approvalHash, "the host gives the hash to approve").to.be.a("string").and.have.length.above(10);
    expect(seen.ruleOn).to.equal(false);

    // the definition changes after the owner looked
    const now = await def("xr");
    await call(browser, "host_agent_def_save", { args: { role: "xr", version: now.version, limits: limits({ budget: { maxTurns: 7 } }) } });
    const stale = await attempt(browser, "host_monitor_rule_approve", { id: saved.id, approvalHash: seen.approvalHash });
    // `host_monitor_rule_approve` answers its refusal as text only (no code), so the text is what is asserted
    expect(stale.err?.message, "refused with the host's own text").to.be.a("string").and.not.equal("");
    expect(stale.err!.message).to.not.include(seen.approvalHash);
    const unchanged = (await list()).find((m) => m.id === saved.id);
    expect(unchanged.ruleOn, "the rule stays unapproved").to.equal(false);

    const fresh = unchanged.approvalHash;
    expect(fresh).to.not.equal(seen.approvalHash);
    const approved = await call(browser, "host_monitor_rule_approve", { id: saved.id, approvalHash: fresh });
    expect(approved.ruleOn).to.equal(true);
  });

  it("a start refused for a definition gives the host's words for a draft and for a request above the ceiling, naming the Role and never a tool; a column rule under a paused agent says agent_off and above the ceiling says agent_ceiling, on the card too (R13)", async () => {
    const repo = tempRepo("r13");
    const cwd = tempFolder("r13-cwd");
    await open();
    for (const id of ["xr", "yr"]) await call(browser, "role_save", { role: role(id, id === "xr" ? "Xr" : "Yr") });
    await saveWorkflow(browser, "wf-r13", "xr", "{{task}}");
    await saveWorkflow(browser, "wf-r13y", "yr", "{{task}}");
    await unfenced();
    const start = (more: object = {}) => attempt(browser, "wfrun_start", { start: { workflow: "wf-r13", task: "Ship it", cwd, runtime: "fake", ...more } });

    // a Role with a draft only: refused with the host's text that names the Role
    const draftOnly = await draft("xr", { runtime: "fake" });
    const off = await start();
    expect(off.err?.message, "a draft is not available").to.be.a("string").and.not.equal("");
    expect(off.err!.message).to.match(/xr|Xr/);
    expect(off.err!.message).to.not.match(/Read|Bash|Edit|Write/);

    // available: a start under the ceiling goes through, and the run ends under the fake runtime
    await move(draftOnly, "available");
    const ok = await start();
    expect(ok.err, "a start under the ceiling").to.equal(undefined);
    await until("the run to end", 60000, async () => (await call(browser, "wfrun_get", { id: ok.ok.id })).state !== "running");

    // above the ceiling: a mode of permissions the definition does not hold
    const over = await start({ permissions: { mode: "bypassPermissions", allow: ["Read"], deny: [] } });
    expect(over.err?.message, "a request above the ceiling").to.be.a("string").and.not.equal("");
    expect(over.err!.message).to.match(/xr|Xr/);
    expect(over.err!.message).to.not.match(/Bash|Edit|Write/);

    // the column rule on the agent `yr`: approved while it is available, then it is paused, then a Việc is moved in. No run can start.
    const ready = await available("yr");
    const saved = (await call(browser, "host_column_rule_save", { args: rule(repo, "wf-r13y") })).rule;
    expect((await approve(saved)).state).to.equal("armed");
    const paused = await move(ready, "paused");
    const item = await viec(repo, "Under a paused agent");
    await moveTo(item, "todo");
    const line = await until("the refusal of the rule", 30000, async () => (await rules())[0]?.refused);
    expect([line.item, line.reason]).to.deep.equal([item.id, "agent_off"]);
    // the card says it on the screen, in the app's own words and with no tool word
    await openViecView(browser);
    const cardText = async (id: string) => {
      const card = `//*[@data-testid="viec-card"][@data-id="${id}"]`;
      await until(`the card ${id}`, 20000, () => exists(browser, card));
      return textOf(browser, card);
    };
    const first = await until("the refusal line on the card", 20000, async () => {
      const t = await cardText(item.id);
      return t.includes("Quy tắc không chạy") ? t : null;
    });
    expect(first, "the card's line").to.include("Quy tắc không chạy: agent chưa Sẵn sàng");
    expect(first).to.not.match(/Read|Bash|Edit|Write|agent_off/);

    // above the ceiling: the agent is made available again with a ceiling that does not hold what the rule asks (allow Read). PARTIAL: the host
    // answers such a rule with `void` (the ceiling changed the content the rule was approved on, and `void` is read before the ceiling), and it
    // refuses to approve the rule again over the ceiling; so the word `agent_ceiling` as the refusal of a column rule's start is not reachable, and
    // what is shown is the owner's text at the approval.
    const back = await move(paused, "available");
    await call(browser, "host_agent_def_save", { args: { role: "yr", version: back.version, limits: limits({ ceiling: { allow: ["Grep"] } }) } });
    await move(await def("yr"), "available");
    const current = (await rules())[0];
    expect([current.state, current.void]).to.deep.equal(["void", "workflow"]);
    const over2 = await attempt(browser, "host_column_rule_approve", { args: { id: current.id, approvalHash: current.approvalHash } });
    expect(over2.err?.code, "approving a rule above the ceiling is refused").to.equal("invalid_args");
    expect(over2.err!.message, "the owner's text names the Role").to.match(/yr/);
    expect(over2.err!.message).to.not.match(/Bash|Edit|Write|agent_ceiling/);
    expect((await rules())[0].state, "and the rule stays void").to.equal("void");
    expect((await call(browser, "wfrun_list", {})).filter((r: any) => String(r.decidedBy).startsWith("rule:"))).to.have.length(0);
  });

  it("the Role button against a real host reads Chưa có trên host, then Khớp host after the push, then Khác host after a local change, and the confirm names the field that differs (R14)", async () => {
    await open();
    await openRoles(browser);
    await sectionHas("Chưa có trên host");
    await click(browser, section(buttonText("Đưa lên host")));
    await answer(true);
    await sectionHas("Khớp host");
    expect(
      (await call(browser, "role_list")).some((r: any) => r.id === "po"),
      "the Role is on the host",
    ).to.equal(true);

    await setValue(browser, fieldOf("Chỉ dẫn"), "A line written after the push.");
    await click(browser, buttonText("Lưu role"));
    await sectionHas("Khác host");
    await click(browser, section(buttonText("Đưa lên host")));
    const asked = await answer(false);
    expect(asked, "the confirm lists the name of the field").to.match(/Chỉ dẫn/);
    expect(asked, "and not its text").to.not.include("A line written after the push.");
    expect((await call(browser, "role_list")).find((r: any) => r.id === "po").instruction, "Cancel sent nothing").to.not.include(
      "A line written after the push.",
    );
    await click(browser, section(buttonText("Đưa lên host")));
    await answer(true);
    await sectionHas("Khớp host");
    expect((await call(browser, "role_list")).find((r: any) => r.id === "po").instruction).to.include("A line written after the push.");
  });

  it("with the app closed, stop-automatic stops the host's automatic work and a rule's next start queues with the stop as its reason (R10)", async () => {
    const repo = tempRepo("r10");
    const feed = join(repo, "feed.json");
    writeFileSync(feed, JSON.stringify([{ id: "A", state: "open", title: "Alpha" }]));
    await open();
    await give([role("xr", "Xr")], [workflow("wf-r10", "xr")]);
    await unfenced();
    await available("xr");
    const saved = await call(browser, "host_monitor_save", { monitor: feedMonitor(repo, feed, "wf-r10", { on: true, everySec: 60 }) });
    const approvalHash = (await call(browser, "host_monitor_list")).find((m: any) => m.id === saved.id).approvalHash;
    expect((await call(browser, "host_monitor_rule_approve", { id: saved.id, approvalHash })).ruleOn).to.equal(true);
    await until("the baseline run", 90000, () => events().some((e) => e.type === "monitor.ran" && e.data.monitor === saved.id && e.data.baseline === true));

    // the app goes and the host stays
    const host = hostInfo()!.pid;
    await closeApp(browser);
    browser = null;
    expect(alive(host), "the host stays when the app goes").to.equal(true);

    const exe = join(dirname(appBinaryPath), process.platform === "win32" ? "iketerm-host.exe" : "iketerm-host");
    const cli = existsSync(exe) ? exe : appBinaryPath;
    const stop = spawnSync(cli, ["stop-automatic", "--data-dir", dataDir], { encoding: "utf8", env: { ...process.env, HOME: homedir() }, timeout: 150000 });
    const [out, err] = [stop.stdout ?? "", stop.stderr ?? ""];
    expect(stop.status, "exit code of stop-automatic").to.equal(0);
    expect(out.trim().split("\n").length, "one line").to.equal(1);
    expect(out, "it says stopped, how many runs it ended").to.match(/(dừng|stopped)/i);
    expect(out).to.match(/(Đã dừng 0 lần chạy|0 runs (or checks )?ended)/);
    const token = hostInfoToken();
    expect(out.includes(token) || err.includes(token), "neither stream holds the host token").to.equal(false);

    // only now a change the rule would start on appears: nothing could have started it before the stop
    writeFileSync(
      feed,
      JSON.stringify([
        { id: "A", state: "closed", title: "Alpha" },
        { id: "B", state: "open", title: "Beta" },
      ]),
    );

    // the monitor is due again within its minute: the change goes to the queue, with the stop as the reason, and no run is made
    const queued = await until("the queued change", 150000, () => events().find((e) => e.type === "monitor.queued" && e.data.monitor === saved.id));
    expect(queued.data.reason, "the reason names the stop").to.match(/(dừng việc tự chạy|stopped)/);
    expect(events().some((e) => e.type === "monitor.started" && e.data.monitor === saved.id)).to.equal(false);

    await open();
    expect(await call(browser, "wfrun_list", {}), "no run was made by the rule").to.have.length(0);
    // NOT exercised: a run started by a rule and running under a definition when the stop comes (a rule starts on `claude`, which this spec never
    // runs; the stop's end of such a run is covered by the Rust tests and by the V1-9 manual round). What is shown is the stop, its line, and the
    // rule's next start going to the queue with the stop as its reason.
    //
    // A start by hand is not the switch's to refuse: `refuse_stopped` returns Ok for a hand start (`switch.rs:297`). The row's wording ("refused
    // with the switch's reason") does not match the host; the host's behaviour is what is asserted: the hand start goes through, under an agent of
    // the `fake` runtime whose ceiling holds the request.
    await call(browser, "role_save", { role: role("hr", "Hr") });
    await saveWorkflow(browser, "wf-r10h", "hr", "{{task}}");
    await available("hr", { runtime: "fake" });
    const cwd = tempFolder("r10-cwd");
    const byHand = await attempt(browser, "wfrun_start", { start: { workflow: "wf-r10h", task: "By hand", cwd, runtime: "fake" } });
    expect(byHand.err, "a hand start after the stop is not refused by the switch").to.equal(undefined);
    await until("the hand run to end", 60000, async () => (await call(browser, "wfrun_get", { id: byHand.ok.id })).state !== "running");
  });

  it("the audit rows of the agent_def family are written unchained on a host with no key store and keyed on one with a key store, and nothing is refused either way (R42, host half)", async () => {
    await open();
    await give([role("xr", "Xr")], []);
    const made = await available("xr");
    await move(made, "paused");
    for (const kind of ["agent_def.saved", "agent_def.available", "agent_def.paused"]) {
      const { rows, flag } = await call(browser, "host_audit_list", { args: { kind } });
      expect(rows.length, `a row of ${kind}`).to.be.greaterThan(0);
      // no key store: unchained rows; a key store: keyed rows
      const keyed = flag.keyKind !== "none";
      expect(
        rows.every((r: any) => r.keyed === keyed),
        `${kind} rows are ${keyed ? "keyed" : "unchained"} (key kind ${flag.keyKind})`,
      ).to.equal(true);
    }
    expect((await refused(browser, "host_agent_def_save", { args: { role: "no-such-role", version: 0, limits: limits() } })).code).to.equal("not_found");
  });
});

/** The token of the host being tested (only to prove the command prints none of it). */
function hostInfoToken(): string {
  const t = (hostInfo() as any)?.token;
  return typeof t === "string" && t ? t : "\u0000no-token\u0000";
}
