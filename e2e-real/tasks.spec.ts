import { expect } from "chai";
import { existsSync, readdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { alive, button, clickAndQuit, closeApp, dataDir, events, hostInfo, invoke, openApp, reset, running, stopHost, until } from "./session.ts";
import { call, click, exists, labelled, named, textOf, useVietnamese } from "./v2.ts";

/** Tasks and Executions seen from the real app (Phase 1): run to the end, outlive the app, and be marked lost when the host dies. */
describe("ikeTerm Tasks in the real app", function () {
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

  const quick = (code: number) => (process.platform === "win32" ? ["cmd", "/c", `exit ${code}`] : ["sh", "-c", `exit ${code}`]);
  const long = () => (process.platform === "win32" ? ["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 300"] : ["sh", "-c", "sleep 300"]);

  const open = async () => {
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
  };
  const makeTask = (title: string) => invoke(browser, "task_create", { title, prompt: "do the thing", cwd: homedir() });
  const run = (task: string, session: string, command: string[]) =>
    invoke(browser, "execution_start", { task, id: session, cols: 80, rows: 24, command, cwd: homedir() });
  const get = (id: string) => invoke(browser, "task_get", { id });

  /** Collects the `task-event`s the page is sent, as `kind` words, in `window.__taskKinds`. */
  const watchEvents = () =>
    browser.execute(() => {
      const w = window as any;
      w.__taskKinds = [];
      const handler = w.__TAURI_INTERNALS__.transformCallback((e: { payload: { kind: string } }) => w.__taskKinds.push(e.payload.kind));
      w.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "task-event", target: { kind: "Any" }, handler });
    });
  const kinds = (): Promise<string[]> => browser.execute(() => (window as any).__taskKinds ?? []);

  it("a Task runs on a host session until it exits, and the page hears each change", async () => {
    await open();
    expect((await invoke(browser, "host_status")).tasks, "the host lists Tasks").to.equal(true);
    await watchEvents();
    const task = await makeTask("Exit 0");
    const e1 = await run(task.id, "tk-run-1", quick(0));
    expect(e1.attempt).to.equal(1);
    await until("the Task to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    expect((await get(task.id)).executions.map((e: any) => [e.attempt, e.observed, e.exitCode])).to.deep.equal([[1, "exited", 0]]);
    // run again with another exit code: a second attempt, and the Task follows it
    const e2 = await run(task.id, "tk-run-2", quick(3));
    expect(e2.attempt).to.equal(2);
    await until("the Task to fail", 40000, async () => (await get(task.id)).task.observed === "failed");
    await until("the events", 10000, async () => (await kinds()).filter((k) => k === "execution.exited").length === 2);
    expect(await kinds()).to.include.members(["task.created", "execution.started", "execution.running", "execution.exited", "task.updated"]);
    // the log has them, and not the prompt
    const types = events().map((e) => e.type);
    expect(types).to.include.members(["task.created", "execution.started", "execution.exited"]);
    expect(JSON.stringify(events())).to.not.include("do the thing");
  });

  it("a running Task is a row of Trang chủ, and Hủy Task with yes cancels it on the host", async () => {
    await open();
    await useVietnamese(browser);
    const task = await makeTask("Treo trên Trang chủ");
    // the fake runtime reads its script from the prompt: it starts and never ends, and no model is called
    const script = [{ event: "started", runtime_session: "s-home" }, { event: "hang" }];
    await invoke(browser, "execution_run", { task: task.id, runtime: "fake", prompt: JSON.stringify(script) });
    await until("the run to be running", 30000, async () => (await get(task.id)).task.observed === "running");

    await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Trang chủ"]`);
    const row = `//*[@data-testid="home-row-task-local-${task.id}"]`;
    await click(browser, `${row}//button[@aria-label="Hủy Task: Treo trên Trang chủ"]`);
    const question = "//*[@data-confirm]";
    await until("the question", 10000, () => exists(browser, question));
    expect(await textOf(browser, question)).to.include("“Treo trên Trang chủ” trên Máy này.");
    expect((await get(task.id)).task.observed, "nothing is cancelled before the answer").to.equal("running");
    await click(browser, `${question}//button[normalize-space(.)="Hủy Task"]`);

    await until("the host to have cancelled the Task", 30000, async () => (await get(task.id)).task.observed === "cancelled");
    await until("the run to end", 30000, async () => (await get(task.id)).executions[0].observed === "exited");
    await until("the row to leave Trang chủ", 30000, async () => !(await exists(browser, row)));
  });

  // V3-5 (4E.9, "The real test"; the automated part of AC164 and AC131). Only the fake runtime runs: a script that starts and never ends.
  it("with a limit of one run a second start waits and starts by itself when the first ends, and a third one is cancelled from Trang chủ", async () => {
    await open();
    await useVietnamese(browser);
    expect((await invoke(browser, "host_status")).places, "the host has the limit").to.equal(true);
    // a runner that cannot fence would keep the request for a day: the fence is off here, and nothing but the fake runtime runs
    const fence = await call(browser, "sandbox_get", {});
    const set = {
      off: true,
      domains: fence.domains,
      onlyFenced: false,
      allowUnfenced: false,
      envExtra: fence.envExtra ?? [],
      readExtra: fence.readExtra ?? [],
    };
    await call(browser, "sandbox_set", set);
    await call(browser, "host_place_limit", { limit: 1 });

    const prompt = JSON.stringify([{ event: "started", runtime_session: "s-wait" }, { event: "hang" }]);
    const make = (title: string) => invoke(browser, "task_create", { title, prompt, cwd: homedir() });
    const start = (task: string) => invoke(browser, "execution_run", { task, runtime: "fake", canWait: true });
    const [first, second, third] = [await make("Chạy trước"), await make("Chờ sau"), await make("Chờ rồi hủy")];
    const run1 = await start(first.id);
    expect(run1.waiting, "the first run takes the place").to.equal(undefined);
    await until("the first to be running", 30000, async () => (await get(first.id)).task.observed === "running");
    const waits: string[] = [];
    for (const t of [second, third]) {
      const { waiting } = await start(t.id);
      expect(waiting?.task, `${t.title} waits`).to.equal(t.id);
      const listed = (await invoke(browser, "task_list", { limit: 50 })).find((x: any) => x.id === t.id);
      // the Desktop reads "the Task changed after it asked" as "the wait is over"
      expect(listed.updatedAt <= waiting.askedAt, `${t.title}: updatedAt ${listed.updatedAt} is not later than askedAt ${waiting.askedAt}`).to.equal(true);
      waits.push(waiting.request);
    }

    await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Trang chủ"]`);
    const row = (request: string) => `//*[@data-testid="home-row-wait-local-${request}"]`;
    for (const request of waits) {
      await until("the waiting row", 30000, () => exists(browser, row(request)));
      expect(await textOf(browser, row(request))).to.include("Chờ chỗ chạy");
    }
    await click(browser, `${row(waits[1])}//button[@aria-label="Hủy lệnh chờ: ${third.title}"]`);
    const question = "//*[@data-confirm]";
    await until("the question", 10000, () => exists(browser, question));
    await click(browser, `${question}//button[normalize-space(.)="Hủy lệnh chờ"]`);
    await until("the cancelled row to leave", 30000, async () => !(await exists(browser, row(waits[1]))));
    const places = await call(browser, "host_place_list", {});
    expect(places.waiting.map((w: any) => w.request)).to.deep.equal([waits[0]]);
    expect(places.removed.map((r: any) => [r.request, r.reason])).to.deep.equal([[waits[1], "cancelled"]]);
    expect((await get(third.id)).executions, "nothing ran for it").to.deep.equal([]);

    await invoke(browser, "execution_cancel", { id: (await get(first.id)).executions[0].id });
    await until("the second to start by itself", 60000, async () => (await get(second.id)).task.observed === "running");
    await until("Trang chủ to show it running", 30000, () => exists(browser, `//*[@data-testid="home-row-task-local-${second.id}"]`));
    expect(await exists(browser, row(waits[0])), "and waiting no more").to.equal(false);
  });

  it("a Task that runs when the app closes with the terminals kept is still running when the app opens again", async () => {
    await open();
    const task = await makeTask("Long");
    await run(task.id, "tk-long", long());
    await until("the run to be running", 30000, async () => (await get(task.id)).task.observed === "running");
    const host = (await running(browser)).host;
    await invoke(browser, "quit_request");
    await (await browser.$('//*[@role="dialog"]')).waitForDisplayed({ timeout: 10000 });
    await clickAndQuit(browser, button("Giữ chạy nền", "Keep running"));
    await closeApp(browser);
    expect(alive(host), "the host outlives the app").to.equal(true);

    await open();
    const again = await get(task.id);
    expect(again.task.observed).to.equal("running");
    expect(again.executions.map((e: any) => [e.session, e.observed])).to.deep.equal([["tk-long", "running"]]);
    expect(hostInfo()?.pid).to.equal(host);
    // and it can still be cancelled: the Task is cancelled at once, the run ends when its session does
    await invoke(browser, "task_cancel", { id: task.id });
    await until("the run to end", 30000, async () => (await get(task.id)).executions[0].observed === "exited");
    expect((await get(task.id)).task.observed).to.equal("cancelled");
  });

  it("a host that died leaves its run lost and the Task failed, and the Task runs again on the new host", async () => {
    await open();
    const task = await makeTask("Cut off");
    await run(task.id, "tk-cut", long());
    await until("the run to be running", 30000, async () => (await get(task.id)).task.observed === "running");
    const old = (await running(browser)).host;
    process.kill(old, "SIGKILL");
    const banner = await browser.$('[data-testid="host-lost-banner"]');
    await banner.waitForDisplayed({ timeout: 20000 });
    // the banner recovers the host by itself (IKE-173)
    await banner.waitForExist({ timeout: 30000, reverse: true });
    expect((await running(browser)).host).to.not.equal(old);
    await until("the run to be lost", 20000, async () => (await get(task.id)).executions[0].observed === "lost");
    expect((await get(task.id)).task.observed).to.equal("failed");
    expect(events().some((e) => e.type === "execution.lost")).to.equal(true);
    await run(task.id, "tk-cut-2", quick(0));
    await until("the second run to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    expect((await get(task.id)).executions.map((e: any) => [e.attempt, e.observed])).to.deep.equal([
      [1, "lost"],
      [2, "exited"],
    ]);
  });

  // V3-7 (4G.9, "The real test"; part of AC234). The fake runtime says the conversation: no model is called.
  it("a run without a terminal can be read in Task, and turning records off empties the folder", async () => {
    await open();
    await useVietnamese(browser);
    const task = await makeTask("Đọc bản ghi");
    const script = [
      { event: "started", runtime_session: "s-record" },
      { event: "said", kind: "text", text: "BAN-GHI đã đọc tệp" },
      { event: "said", kind: "call", tool: "Bash", input: { command: "npm test" }, call: "c1" },
      { event: "said", kind: "result", call: "c1", text: "3 passed" },
      { event: "finished", outcome: "succeeded", exit_code: 0 },
    ];
    await invoke(browser, "execution_run", { task: task.id, runtime: "fake", prompt: JSON.stringify(script) });
    await until("the run to succeed", 40000, async () => (await get(task.id)).task.observed === "succeeded");
    const execution: string = (await get(task.id)).executions[0].id;
    // the writer may still be at the end of the file when the run is already over (4G.9: up to about 45 s)
    const read = () => call(browser, "host_transcript_get", { execution });
    await until("the record to be done", 60000, async () => (await read()).state !== "going");
    // a macOS runner may have a key store the host cannot read: then nothing is kept, and the app says why
    const unread = (await read()).reason === "secrets_unread";
    if (unread) console.log("      this host cannot read the key store: the record is secrets_unread, and no file is made");
    const folder = join(dataDir, "transcripts");
    const files = () => (existsSync(folder) ? readdirSync(folder).filter((f) => f.startsWith(execution)) : []);
    if (!unread) expect(files(), "the record is a file of the data folder").to.not.deep.equal([]);

    await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Agents"]`);
    await click(browser, `${labelled("Cách xem")}//button[normalize-space(.)="Task"]`);
    await click(browser, `//*[@data-testid="task-${task.id}"]`);
    await click(browser, `//*[@data-testid="run-record-${execution}"]`);
    const dialog = '//*[@data-testid="run-record"]';
    const rowOrNone = `${dialog}//*[@data-testid="run-record-row" or @data-testid="run-record-none"]`;
    await until("the record on screen", 20000, () => exists(browser, rowOrNone));
    const shown = await textOf(browser, dialog);
    expect(shown).to.include("không phải bằng chứng");
    if (unread) expect(shown).to.include("Host không đọc được kho khóa nên không lưu");
    else {
      await until("the whole record on screen", 20000, async () => (await textOf(browser, dialog)).includes("Kết thúc: xong"));
      const whole = await textOf(browser, dialog);
      expect(whole).to.include("BAN-GHI đã đọc tệp");
      expect(whole).to.include("Bash");
      expect(whole).to.include("npm test");
      expect(whole).to.include("3 passed");
    }
    await click(browser, `${dialog}//button[normalize-space(.)="Đóng"]`);
    await until("the dialog to close", 10000, async () => !(await exists(browser, dialog)));

    await click(browser, named("button", "Cài đặt"));
    await click(browser, `${labelled("Mục cài đặt")}//button[normalize-space(.)="Agent"]`);
    const toggle = '//*[@data-testid="record-keep"]';
    await until("the switch to be on", 20000, () => exists(browser, `${toggle}[@aria-checked="true" and not(@disabled)]`));
    await click(browser, toggle);
    const question = "//*[@data-confirm]";
    await until("the question", 10000, () => exists(browser, question));
    expect(await textOf(browser, question)).to.include("Tắt và xóa mọi bản ghi đang lưu trên Máy này?");
    await click(browser, `${question}//button[normalize-space(.)="Tắt và xóa"]`);
    const said = '//*[@data-testid="record-keep-said"]';
    await until("the answer", 20000, () => exists(browser, said));
    expect(await textOf(browser, said)).to.equal("Đã tắt và xóa các bản ghi.");
    await until("no file of the run to be left", 20000, async () => files().length === 0);
    const gone = await read();
    expect([gone.state, gone.reason, gone.entries]).to.deep.equal(["none", unread ? "secrets_unread" : "removed", []]);
  });
});
