import { expect } from "chai";
import { symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { closeApp, openApp, reset, stopHost, until } from "./session.ts";
import {
  attempt,
  call,
  choose,
  click,
  exists,
  fieldOf,
  setValue,
  giveViec,
  ipcSeen,
  labelled,
  pressDown,
  refused,
  reloadPage,
  removeTempFolders,
  requireSafeHome,
  saveDepartment,
  saveTeam,
  saveWorkflow,
  seedAgents,
  tempFolder,
  tempRepo,
  textOf,
  useVietnamese,
  watchIpc,
} from "./v2.ts";

/**
 * The Đội, departments, workflow uses and the Agent Board against a real host (V2-3, V2-4, V2-7, V2-8; IKE-354 rows R15 to R18, R22 to R27, R46 for
 * the refusals, and the host half of R42). The host of a throwaway HOME has no key store, so its audit rows are unchained and nothing is refused for
 * the key. Agents have the `fake` runtime where a run is made, and nothing here starts a run on `claude`. Commands go through the webview's own IPC.
 * Where a row says "on the screen", the test reads the screen; a row it reads only through the host is said so in its name.
 */
describe("ikeTerm Đội, departments, uses and the Agent Board on a real host", function () {
  this.timeout(240000);
  let browser: any;

  // a column rule is approved on an agent of the `claude` runtime here (R26): never against a developer's own data
  before(() => requireSafeHome());
  after(() => removeTempFolders());
  beforeEach(async () => {
    browser = null;
    await reset();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await useVietnamese(browser);
  });
  afterEach(async () => {
    if (browser) await closeApp(browser);
    await stopHost();
  });

  const withWorkflow = () => saveWorkflow(browser, "wf-org", "a1", "{{task}}");
  const teams = async (): Promise<any[]> => (await call(browser, "host_team_list")).teams;
  const uses = async (): Promise<any[]> => (await call(browser, "host_workflow_use_list")).uses;
  const pause = async (role: string) => {
    const d = (await call(browser, "host_agent_def_list")).agents.find((a: any) => a.role === role);
    return call(browser, "host_agent_def_move", { args: { role, version: d.version, to: "paused" } });
  };

  it("a rename of an Đội whose member is Tạm dừng succeeds and raises the version by one (R16, through the host)", async () => {
    await seedAgents(browser, ["a1", "a2", "b1"], { runtime: "fake" });
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const team = await saveTeam(browser, "Doi A", "a1", ["a1", "a2"], dept.id);
    await pause("a2");
    const before = (await teams()).find((t) => t.id === team.id);
    expect(before.states.a2, "the host's word for the member").to.equal("paused");
    const renamed = (
      await call(browser, "host_team_save", {
        args: {
          id: team.id,
          version: before.version,
          name: "Doi A hai",
          description: before.description,
          lead: before.lead,
          members: before.members,
          repos: before.repos,
          department: before.department,
        },
      })
    ).team;
    expect([renamed.name, renamed.version, renamed.states.a2]).to.deep.equal(["Doi A hai", before.version + 1, "paused"]);
    expect((await teams()).find((t) => t.id === team.id).name).to.equal("Doi A hai");
  });

  it("a delete of an Đội is refused with the host's own words when a workflow use names it, and the record stays (R17, through the host)", async () => {
    const repo = tempRepo("r17");
    await seedAgents(browser, ["a1", "a2"], { runtime: "fake" });
    await withWorkflow();
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const team = await saveTeam(browser, "Doi A", "a1", ["a1", "a2"], dept.id);
    await call(browser, "host_workflow_use_save", { args: { version: 0, department: dept.id, team: team.id, workflow: "wf-org", folders: [repo] } });
    const no = await refused(browser, "host_team_delete", { args: { id: team.id, version: team.version } });
    expect(no.code, "a refusal that says the record is still in use").to.equal("exists");
    expect(no.message, "the host's own text: a use names it").to.include("còn cách dùng quy trình");
    expect(no.message).to.not.include(team.id);
    expect(
      (await teams()).map((t) => t.id),
      "the record stays",
    ).to.include(team.id);
    // the same text is what the owner reads on the screen when the screen deletes it is covered by `e2e/teams-uses.spec.ts` on the mock; here the host's text is kept
    console.log(`      R17 host text: ${no.code}: ${no.message}`);
  });

  it("a delete of an Đội is refused with the host's own words when a Việc is given to it, and the record stays (R17b, through the host)", async () => {
    const repo = tempRepo("r17b");
    await seedAgents(browser, ["a1", "a2"], { runtime: "fake" });
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const team = await saveTeam(browser, "Doi A", "a1", ["a1", "a2"], dept.id);
    await giveViec(browser, repo, "Given to the team", { kind: "team", id: team.id });
    const no = await refused(browser, "host_team_delete", { args: { id: team.id, version: team.version } });
    expect(no.code).to.equal("exists");
    expect(no.message, "the host's own text: a Việc is given to it").to.include("còn Việc giao cho mục này");
    expect(no.message).to.not.include(team.id);
    expect(
      (await teams()).map((t) => t.id),
      "the record stays",
    ).to.include(team.id);
    console.log(`      R17b host text: ${no.code}: ${no.message}`);
  });

  it("the host refuses a folder that is relative, missing, not a folder, outside any git repo or a network spelling with the item number only, and stores a folder of a repo in its canonical form (R18, R46 refusals)", async () => {
    const repo = tempRepo("r18");
    const plain = tempFolder("r18-plain");
    const file = join(repo, "a-file.txt");
    writeFileSync(file, "x");
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    await withWorkflow();
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const save = (folders: string[]) => attempt(browser, "host_workflow_use_save", { args: { version: 0, department: dept.id, workflow: "wf-org", folders } });
    const bad: [string, string][] = [
      ["relative", "relative/folder"],
      ["missing", join(repo, "does-not-exist")],
      ["not a folder", file],
      ["outside any git repo", plain],
      ["a network spelling", "//server/share/folder"],
    ];
    for (const [what, folder] of bad) {
      // the bad folder is the second one: the refusal names item 2, and holds no part of the path
      const r = await save([repo, folder]);
      expect(r.err?.code, `${what}: refused`).to.equal("invalid_args");
      expect(r.err!.message, `${what}: names the item number`).to.match(/2/);
      for (const piece of [folder, plain, "does-not-exist", "a-file.txt", "server"]) {
        if (folder.includes(piece)) expect(r.err!.message, `${what}: no path in the text`).to.not.include(piece);
      }
    }
    expect(await uses(), "nothing was stored by a refusal").to.have.length(0);

    // a folder inside a repo: stored in its canonical form (a link to the repo is stored as the repo itself where links exist)
    const folders = [repo];
    if (process.platform !== "win32") {
      const link = join(tempFolder("r18-link"), "to-repo");
      symlinkSync(repo, link);
      folders.push(link);
    }
    const ok = await save(folders);
    expect(ok.err, JSON.stringify(ok.err)).to.equal(undefined);
    const stored = ok.ok.workflowUse.folders.map((f: any) => f.path);
    expect(stored[0]).to.equal(repo);
    expect(
      stored.every((p: string) => p === repo),
      "every spelling is the canonical folder",
    ).to.equal(true);
  });

  it("the audit rows of the team, department and workflow_use families are written unchained on a host with no key store and keyed on one with a key store, and nothing is refused either way (R42, host half)", async () => {
    const repo = tempRepo("r42");
    await seedAgents(browser, ["a1", "a2"], { runtime: "fake" });
    await withWorkflow();
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const team = await saveTeam(browser, "Doi A", "a1", ["a1", "a2"], dept.id);
    const made = await call(browser, "host_workflow_use_save", { args: { version: 0, department: dept.id, workflow: "wf-org", folders: [repo] } });
    await call(browser, "host_workflow_use_delete", { args: { id: made.workflowUse.id, version: made.workflowUse.version } });
    await call(browser, "host_team_delete", { args: { id: team.id, version: team.version } });
    await call(browser, "host_department_delete", { args: { id: dept.id, version: dept.version } });
    for (const kind of ["team.saved", "team.deleted", "department.saved", "department.deleted", "workflow_use.saved", "workflow_use.deleted"]) {
      const { rows, flag } = await call(browser, "host_audit_list", { args: { kind } });
      expect(rows.length, `a row of ${kind}`).to.be.greaterThan(0);
      // no key store: unchained rows; a key store: keyed rows
      const keyed = flag.keyKind !== "none";
      expect(
        rows.every((r: any) => r.keyed === keyed),
        `${kind} rows are ${keyed ? "keyed" : "unchained"} (key kind ${flag.keyKind})`,
      ).to.equal(true);
    }
    // the chain: with no key store nothing in it can be checked (`cannot_verify`, never `broken`); with a key store it is never `broken` and no range says the key is missing
    const verdict = await call(browser, "host_audit_verify");
    const noKey = (await call(browser, "host_audit_list", { args: { kind: "team.saved" } })).flag.keyKind === "none";
    const whys: string[] = verdict.ranges.map((r: any) => r.why);
    console.log(`      R42 verdict: ${verdict.status}, ranges: ${whys.join(", ") || "none"}`);
    expect(verdict.status, "the chain is never broken").to.not.equal("broken");
    if (noKey) {
      expect(verdict.status, "no key store: nothing can be checked").to.equal("cannot_verify");
    } else {
      // a key store: the rows are checked. A fresh host still has unchained marks of its own (the first rows before the key, `audit.restarted`,
      // `audit.unvouched`), so the verdict may read `cannot_verify` for those ranges; what must not appear is a range that says the key is missing.
      expect(
        whys.filter((w) => ["key_lost", "key_unavailable", "no_key_store"].includes(w)),
        "no range says the key is missing",
      ).to.deep.equal([]);
    }
  });

  // ---- the Agent Board (V2-8). The page is opened on the Agents view; the board is its layout "Bảng agent", the Việc board is "Việc".
  const AGENTS = labelled("Chế độ xem");
  const LAYOUT = (name: string) => `${labelled("Cách xem")}//button[normalize-space(.)="${name}"]`;
  const gone = (what: string, ms: number, f: () => Promise<boolean>) => until(what, ms, f);
  /** Opens the Agents view. `beforeView` runs once the page is up and before the view reads anything. */
  const openAgents = async (beforeView?: () => Promise<void>) => {
    await browser.execute(() => {
      localStorage.setItem("iketerm.agentsLayout", "tasks");
      localStorage.setItem("iketerm.viecSeen", "1");
      // the board remembers its window: start from its default (30 days), whatever an earlier run left
      localStorage.removeItem("iketerm.agentBoardDays");
    });
    await reloadPage(browser);
    await beforeView?.();
    await click(browser, `${AGENTS}//button[normalize-space(.)="Agents"]`);
  };
  const layout = async (name: string) => click(browser, LAYOUT(name));
  const openBoard = async () => {
    await openAgents();
    await layout("Bảng agent");
    await gone("the board rows", 30000, async () => (await browser.execute(() => document.querySelectorAll('[data-testid="board-agent"]').length)) > 0);
  };
  const openViec = async () => {
    await openAgents();
    await layout("Việc");
    await gone("the Việc board", 30000, async () => exists(browser, '//*[@data-testid="viec-view"]'));
  };
  /** A card of the Việc board; the failure says what the board showed. */
  const cardOf = async (id: string) => {
    const card = `//*[@data-testid="viec-card"][@data-id="${id}"]`;
    try {
      await gone(`the card ${id}`, 20000, async () => exists(browser, card));
    } catch (e) {
      throw new Error(
        `${(e as Error).message}; the board showed: ${(await textOf(browser, '//*[@data-testid="viec-view"]')).replace(/\s+/g, " ").slice(0, 400)}`,
      );
    }
    return card;
  };
  /** The board as the page shows it: departments, their Đội, the Việc each holds and the agents with their words, read from the page's own parts. */
  const boardModel = (): Promise<any[]> =>
    browser.execute(() => {
      const keys = (e: Element) => [...e.querySelectorAll('[data-testid="board-held"]')].map((h) => h.querySelector("span")?.textContent?.trim() ?? "");
      return [...document.querySelectorAll('[data-testid="board-group"]')].map((g) => ({
        name: g.querySelector("h3 span")?.textContent?.trim() ?? "",
        teams: [...g.querySelectorAll('[data-testid="board-team"]')].map((t) => ({
          name: t.querySelector("h4")?.textContent?.trim() ?? "",
          held: [...t.querySelectorAll('[data-testid="board-held"]')]
            .filter((h) => !h.closest('[data-testid="board-agent"]'))
            .map((h) => h.querySelector("span")?.textContent?.trim() ?? ""),
          agents: [...t.querySelectorAll('[data-testid="board-agent"]')].map((a) => ({ text: (a as HTMLElement).innerText, held: keys(a) })),
        })),
      }));
    });
  const stateWord: Record<string, string> = {
    available: "Sẵn sàng",
    paused: "Đang tạm dừng",
    draft: "Nháp",
    configured: "Đã cấu hình",
    terminated: "Đã chấm dứt",
  };
  const OK_RUN = JSON.stringify([
    { event: "started", runtime_session: "s-org" },
    { event: "finished", outcome: "succeeded", result: JSON.stringify({ summary: "fine", findings: [], trace: {} }) },
  ]);
  /** Two Đội of two agents, in one department; a1 has one finished run under the `fake` runtime. */
  const world = async () => {
    const repo = tempRepo("board");
    const cwd = tempFolder("board-cwd");
    await seedAgents(browser, ["a1", "a2", "b1", "b2"], { runtime: "fake" });
    await saveWorkflow(browser, "wf-org", "a1", OK_RUN);
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const ta = await saveTeam(browser, "Doi A", "a1", ["a1", "a2"], dept.id);
    const tb = await saveTeam(browser, "Doi B", "b1", ["b1", "b2"], dept.id);
    const run = await call(browser, "wfrun_start", { start: { workflow: "wf-org", task: "x", cwd, runtime: "fake" } });
    await until("the run to end", 60000, async () => (await call(browser, "wfrun_get", { id: run.id })).state === "done");
    return { repo, dept, ta, tb };
  };

  it("the board with agents in two Đội shows each agent's name and the host's state word, the figures of eval_stats for the window and the Việc each agent or Đội holds, and sums nothing itself (R22)", async () => {
    const { repo, dept, ta, tb } = await world();
    const v1 = await giveViec(browser, repo, "Held by the agent", { kind: "agent", id: "a1" });
    const v2 = await giveViec(browser, repo, "Held by the team", { kind: "team", id: ta.id });
    await pause("b2");
    const items: any[] = (await call(browser, "host_item_list", { args: {} })).items;
    const heldBy = (kind: string, id: string) =>
      items
        .filter((i) => i.assigneeTarget?.kind === kind && i.assigneeTarget?.id === id && !["done", "cancelled"].includes(i.status))
        .map((i) => i.key)
        .sort();
    await openBoard();
    // the rows show first and the Việc each holds a moment later: wait until the board holds what the host's own list says
    const model = await until("the board to show the Việc each target holds", 30000, async () => {
      const m = await boardModel();
      const t = m[0]?.teams.find((x: any) => x.name === ta.name);
      return t && JSON.stringify([...t.held].sort()) === JSON.stringify(heldBy("team", ta.id)) && t.agents.some((a: any) => a.held.length > 0) ? m : null;
    });
    expect(
      model.map((g) => g.name),
      "grouped by department",
    ).to.deep.equal([dept.name]);
    expect(
      model[0].teams.map((t: any) => t.name),
      "and by Đội",
    ).to.have.members([ta.name, tb.name]);

    // the Việc each target holds equals the host's own list
    const team = (name: string) => model[0].teams.find((t: any) => t.name === name);
    expect(team(ta.name).held.sort()).to.deep.equal(heldBy("team", ta.id));
    expect(team(tb.name).held.sort()).to.deep.equal(heldBy("team", tb.id));
    expect([v1.key, v2.key].sort(), "both Việc are the ones given").to.deep.equal([...heldBy("agent", "a1"), ...heldBy("team", ta.id)].sort());

    // the figures of the window equal the host's, and an agent with no run says so
    const stats = async (days: number) => (await call(browser, "eval_stats", { days, by: "role" })).groups as any[];
    const agentRow = (name: string) =>
      model
        .flatMap((g) => g.teams)
        .flatMap((t: any) => t.agents)
        .find((a: any) => a.text.includes(name));
    const groups30 = await stats(30);
    expect(groups30.length, "the host has figures to show").to.be.greaterThan(0);
    for (const g of groups30) {
      expect(agentRow(g.name).text).to.include(`Lần chạy ${g.runs} · Thành công ${g.succeeded} · Hỏng ${g.failed}`);
    }
    expect(agentRow("Agent a2").text).to.include("chưa có số liệu");
    for (const [id, name] of [
      ["a1", "Agent a1"],
      ["a2", "Agent a2"],
      ["b1", "Agent b1"],
      ["b2", "Agent b2"],
    ]) {
      const host = (await call(browser, "host_agent_def_list")).agents.find((a: any) => a.role === id);
      expect(agentRow(name).text, `${name} shows the host's word`).to.include(stateWord[host.state]);
      expect(agentRow(name).held.sort()).to.deep.equal(heldBy("agent", id));
    }
    const text = await textOf(browser, '//*[@data-testid="board-group"]');
    expect(text.length, "the group's text was read").to.be.greaterThan(50);
    expect(text, "no ratio of its own").to.not.include("%");
    const teamLine = await textOf(browser, '//*[@data-testid="board-team"]//h4/ancestor::div[1]');
    expect(teamLine, "the Đội line was found").to.include(ta.name);
    expect(teamLine, "a team line has no figures").to.not.include("Lần chạy");

    // another window (the board opens on its default, 30 days): the page asks the host for 7 days, and shows the host's figures for them. The runs are all of now, so the 7-day and the 30-day
    // figures are equal: what this shows is the request (the window sent), not that the figures differ between windows.
    await watchIpc(browser);
    await click(browser, '//button[starts-with(normalize-space(.), "7 ngày")]');
    const asked7 = await until("the request for 7 days", 20000, async () =>
      (await ipcSeen(browser)).find((c) => c.cmd === "eval_stats" && /"days":\s*7\b/.test(c.body)),
    );
    expect(asked7.cmd).to.equal("eval_stats");
    const seven = await stats(7);
    await gone("the figures of 7 days", 20000, async () =>
      (await textOf(browser, '//*[@data-testid="board-group"]')).includes(`Lần chạy ${seven[0].runs} · Thành công ${seven[0].succeeded}`),
    );
  });

  it("the card of a Việc whose agent was then paused carries one mark line with the agent's name and the host's word (R23)", async () => {
    const { repo } = await world();
    const item = await giveViec(browser, repo, "Marked once", { kind: "agent", id: "a1" });
    await openViec();
    const card = await cardOf(item.id);
    expect(await textOf(browser, card), "no mark while the agent is available").to.not.include("Đang tạm dừng");
    await pause("a1");
    await openViec();
    await cardOf(item.id);
    const text = await textOf(browser, card);
    expect(text, "the mark: name, a dot, the word").to.include("Agent a1 · chưa Sẵn sàng: Đang tạm dừng");
    expect(text.split("Agent a1 · chưa Sẵn sàng: Đang tạm dừng").length - 1, "once").to.equal(1);
  });

  // AC98 (b). The fake runtime is a thread of the host: that the agent's process is gone is not shown here.
  it("a workflow step run by an agent, stopped from Trang chủ, reads Đã hủy on Bảng agent (AC98)", async () => {
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    await saveWorkflow(browser, "wf-stop", "a1", JSON.stringify([{ event: "started", runtime_session: "s-stop" }, { event: "hang" }]));
    const run = await call(browser, "wfrun_start", { start: { workflow: "wf-stop", task: "x", cwd: tempFolder("stop-cwd"), runtime: "fake" } });
    const step: any = await until("the step to run", 40000, async () =>
      (await call(browser, "task_list", { limit: 50 })).find((t: any) => t.run?.run === run.id && t.run.step === "a" && t.observed === "running"),
    );
    await click(browser, `${AGENTS}//button[normalize-space(.)="Trang chủ"]`);
    await click(browser, `//*[@data-stop="run-local-${run.id}"]`);
    await click(browser, '//*[@data-confirm]//button[normalize-space(.)="Hủy lần chạy"]');
    await until("the run and its step to be over", 40000, async () => {
      const [r, t] = [await call(browser, "wfrun_get", { id: run.id }), await call(browser, "task_get", { id: step.id })];
      return r.state === "cancelled" && t.executions[0].observed === "exited";
    });

    await openBoard();
    let line = "";
    await until("the agent's line to say how its run ended", 30000, async () => {
      line = await textOf(browser, '//*[@data-testid="board-agent"]//*[@data-testid="board-activity"]');
      return line.includes("Lần gần nhất: Đã hủy");
    }).catch((e: Error) => {
      throw new Error(`${e.message}; the line read: ${line}`);
    });
  });

  it("each agent's activity line says what the host says it runs now and how its last lần chạy ended, and the board makes no call outside the list (R24)", async () => {
    await world();
    await openAgents(() =>
      browser.execute(() => {
        // the page's calls reach the host as requests of the `ipc` scheme (a command is the last part of the address) or through the internals
        const w = window as any;
        w.__seenCommands = [];
        const inner = w.__TAURI_INTERNALS__;
        const original = inner.invoke.bind(inner);
        inner.invoke = (cmd: string, ...rest: unknown[]) => (w.__seenCommands.push(cmd), original(cmd, ...rest));
        const fetched = w.fetch.bind(w);
        w.fetch = (input: any, ...rest: unknown[]) => {
          const url = String(input?.url ?? input);
          if (/ipc/.test(url)) w.__seenCommands.push(decodeURIComponent(url.split("?")[0].split("/").pop() ?? ""));
          return fetched(input, ...rest);
        };
      }),
    );
    // count only what the page does from the board's own click: the terminal view writes to the pty by itself on Windows (a first `pty_write`, seen
    // before the Agents view was opened), and that is not the board's call
    await browser.execute(() => {
      (window as any).__seenCommands.length = 0;
    });
    await layout("Bảng agent");
    // AC86 and AC88: the words of what runs now, and of how the last lần chạy ended
    const nowWord: Record<string, string> = {
      idle: "Không chạy gì",
      starting: "Đang khởi động",
      running: "Đang chạy",
      waiting: "Đang chờ",
      unreadable: "Không đọc được",
    };
    const outcomeWord: Record<string, string> = {
      succeeded: "Xong",
      failed: "Lỗi",
      cancelled: "Đã hủy",
      limit_reached: "Chạm giới hạn",
      lost: "Mất liên lạc",
    };
    // each row's own line, once none is still being read
    let read: string[] = [];
    const rows: { text: string; line: string }[] = await until("the four activity lines", 30000, async () => {
      const r: { text: string; line: string }[] = await browser.execute(() =>
        [...document.querySelectorAll('[data-testid="board-agent"]')].map((a) => ({
          text: (a as HTMLElement).innerText,
          line: a.querySelector('[data-testid="board-activity"]')?.textContent?.trim() ?? "",
        })),
      );
      read = r.map((x) => x.line);
      return r.length === 4 && r.every((x) => Object.values(nowWord).some((w) => x.line.startsWith(w))) ? r : null;
    }).catch((e: Error) => {
      throw new Error(`${e.message}; the lines read: ${JSON.stringify(read)}`);
    });
    expect(
      rows.filter((r) => r.text.includes("host này chưa báo hoạt động")),
      "no agent says the host does not report activity",
    ).to.deep.equal([]);
    const body = await textOf(browser, "//body");
    expect(body, "the figures line speaks of the totals alone").to.include("Số liệu cộng dồn của lần chạy headless.");
    expect(body).to.not.include("chưa có kết quả gần nhất");

    // the owner's "Làm mới" makes the board read again: the calls it makes are the ones seen
    const commands = (): Promise<string[]> => browser.execute(() => (window as any).__seenCommands);
    const figures = (await commands()).filter((c) => c === "eval_stats").length;
    await click(browser, '//button[normalize-space(.)="Làm mới"]');
    const seen: string[] = await until("the board's reads", 20000, async () => {
      const c = await commands();
      return c.filter((x) => x === "eval_stats").length > figures && c.includes("host_agent_activity") ? c : null;
    });
    console.log(`      R24 calls seen: ${[...new Set(seen)].join(", ")}`);
    console.log(`      R24 lines: ${read.join(" | ")}`);

    // only now the test's own calls, which the page records too: who ran comes from the figures, the words from the host's own answer
    const ran = (await call(browser, "eval_stats", { days: 30, by: "role" })).groups.map((g: any) => g.name);
    expect(ran, "one agent ran in this world").to.deep.equal(["Agent a1"]);
    const activity: any[] = (await call(browser, "host_agent_activity")).agents;
    for (const id of ["a1", "a2", "b1", "b2"]) {
      const host = activity.find((x) => x.role === id);
      const line = rows.find((r) => r.text.includes(`Agent ${id}`))!.line;
      expect([host.now, host.going], `${id}: the host has nothing going`).to.deep.equal(["idle", []]);
      if (id === "a1") {
        expect(host.last?.outcome, "a1: the host's last result").to.equal("succeeded");
        // how long ago is left open: a slow start can cross a minute
        const start = `${nowWord[host.now]} · Lần gần nhất: ${outcomeWord[host.last.outcome]}, `;
        expect(line.slice(0, start.length), "a1: the line").to.equal(start);
        expect(line.slice(start.length), "a1: how long ago").to.match(/^(vừa rồi|.+ trước)$/);
      } else {
        expect(host.last ?? null, `${id}: the host has no last result`).to.equal(null);
        expect(line, `${id}: nothing about the past`).to.equal(nowWord[host.now]);
      }
    }
    // the reads the spec allows the board (AC287, and the activity read of V3-3) and the ones the page makes on its own; nothing else
    const allowed = new Set([
      "host_status",
      "host_agent_activity",
      // the page's own command palette search (App.tsx), not the board's
      "session_search",
      // the page's own file drop (App.tsx) subscribes again when its first tab is there, which on a slow machine is after the board's click;
      // a subscription asks the host nothing
      "plugin:event|listen",
      "plugin:event|unlisten",
      "secret_exists",
      "host_agent_def_list",
      "role_list",
      "host_team_list",
      "host_department_list",
      "host_workflow_use_list",
      "eval_stats",
      "host_item_board",
      "host_item_list",
      "host_item_get",
      "host_item_detail",
      "host_column_rule_list",
      "workflow_get",
    ]);
    expect(
      [...new Set(seen)].filter((c) => !allowed.has(c)),
      "a call the board is not allowed to make",
    ).to.deep.equal([]);
  });

  it("Giao Việc… writes only the target, and the second click opens the give dialog where the sentence about the plain route shows (R25)", async () => {
    const { repo } = await world();
    const item = await giveViec(browser, repo, "To give", undefined, "todo");
    await openBoard();
    const tasksBefore = (await call(browser, "task_list", { limit: 200 })).length;
    const runsBefore = (await call(browser, "wfrun_list", {})).length;
    await click(browser, labelled("Giao Việc cho Agent a2"));
    const dialog = '//*[@data-testid="board-give-dialog"]';
    await click(browser, `${dialog}//button[normalize-space(.)="Đọc danh sách"]`);
    await click(browser, `${dialog}//*[@role="option"][contains(., "${item.key}")]`);
    await click(browser, `${dialog}//button[normalize-space(.)="Giao"]`);
    const given = await until("the typed target", 20000, async () => {
      const i = (await call(browser, "host_item_list", { args: {} })).items.find((x: any) => x.id === item.id);
      return i.assigneeTarget?.id === "a2" ? i : null;
    });
    expect([given.assigneeTarget.kind, given.assigneeTarget.id, given.status]).to.deep.equal(["agent", "a2", "todo"]);
    expect((await call(browser, "task_list", { limit: 200 })).length, "no Execution was made").to.equal(tasksBefore);
    expect((await call(browser, "wfrun_list", {})).length, "and no run").to.equal(runsBefore);

    // the second, separate click
    await click(browser, `${dialog}//button[starts-with(normalize-space(.), "Giao để chạy")]`);
    const give = '//*[@data-testid="viec-give-dialog"]';
    await (await browser.$(give)).waitForExist({ timeout: 20000 });
    expect(await textOf(browser, give)).to.include("Lượt giao này không có Role, nên không chạy dưới giới hạn của agent.");
    await click(browser, `${give}//button[normalize-space(.)="Hủy" or normalize-space(.)="Đóng"]`);
    expect((await call(browser, "task_list", { limit: 200 })).length, "cancel made nothing").to.equal(tasksBefore);
  });

  /** Opens the question on leaving Chờ xếp for a Việc of the Việc board and returns its dialog. */
  const askToLeave = async (key: string) => {
    await openViec();
    const on = await browser.execute(() => document.querySelector('[role=switch][aria-label="Cột Chờ xếp"]')?.getAttribute("aria-checked") === "true");
    if (!on) await click(browser, '//*[@role="switch"][@aria-label="Cột Chờ xếp"]');
    await pressDown(browser, labelled(`Thao tác của ${key}`));
    await click(browser, '//*[@role="menuitem"][normalize-space(.)="Chuyển sang Chưa giao"]');
    const question = `//*[@role="dialog"][contains(normalize-space(.), "Chuyển ${key} ra khỏi Chờ xếp?")]`;
    await (await browser.$(question)).waitForExist({ timeout: 20000 });
    return question;
  };
  const buttonsOf = (xpath: string): Promise<{ name: string; disabled: boolean }[]> =>
    browser.execute((x: string) => {
      const el = document.evaluate(x, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue as HTMLElement;
      return [...el.querySelectorAll("button")].map((b) => ({ name: b.innerText.trim(), disabled: (b as HTMLButtonElement).disabled }));
    }, xpath);

  it("moving a Việc with a typed target out of Chờ xếp asks once with three buttons, and Chuyển và giao… is off with its reason when an approved column rule is on Chưa giao (R26)", async () => {
    const { repo } = await world();
    const item = await giveViec(browser, repo, "Parked with a target", { kind: "agent", id: "a2" }, "backlog");
    let q = await askToLeave(item.key);
    let buttons = await buttonsOf(q);
    console.log(`      R26 buttons: ${buttons.map((b) => `${b.name}${b.disabled ? " (off)" : ""}`).join(" | ")}`);
    const real = buttons.filter((b) => b.name !== "");
    expect(real, "three buttons").to.have.length(3);
    const withGive = real.find((b) => b.name.startsWith("Chuyển và giao"));
    expect(withGive?.disabled, "Chuyển và giao… is on without a rule").to.equal(false);
    expect((await call(browser, "host_item_list", { args: {} })).items.find((i: any) => i.id === item.id).status, "nothing moved").to.equal("backlog");

    // a column rule on Chưa giao, approved: the button is off and says why. The agent `a1` has the runtime `fake`; the rule is on a Role of the `claude` runtime
    // that no Việc ever starts here (the Việc stays in Chờ xếp).
    await click(browser, `${q}//button[normalize-space(.)="${real.find((b) => !b.name.startsWith("Chuyển"))!.name}"]`);
    await call(browser, "sandbox_set", { off: false, domains: [], onlyFenced: false, allowUnfenced: true });
    await seedAgents(browser, ["rr"], {});
    await saveWorkflow(browser, "wf-rule", "rr", "{{task}}");
    const saved = (
      await call(browser, "host_column_rule_save", {
        args: {
          repo,
          status: "todo",
          workflow: "wf-rule",
          prompt: "Do it",
          rule: { perHour: 1, permissions: { mode: "default", allow: ["Read"], deny: [] }, limits: { maxSeconds: 120 } },
        },
      })
    ).rule;
    const armed = (await call(browser, "host_column_rule_approve", { args: { id: saved.id, approvalHash: saved.approvalHash } })).rule;
    expect(armed.state).to.equal("armed");
    q = await askToLeave(item.key);
    buttons = await buttonsOf(q);
    const off = buttons.find((b) => b.name.startsWith("Chuyển và giao"));
    expect(off?.disabled, "Chuyển và giao… is off under an approved rule").to.equal(true);
    expect(await textOf(browser, q), "with its reason").to.include("Cột Chưa giao có quy tắc đã duyệt");
    expect((await call(browser, "host_item_list", { args: {} })).items.find((i: any) => i.id === item.id).status).to.equal("backlog");
    expect((await call(browser, "wfrun_list", {})).filter((r: any) => String(r.decidedBy).startsWith("rule:"))).to.have.length(0);
  });

  it("a move the host refuses (the Việc was closed meanwhile) shows the host's words in the Việc board's refusal line, changes nothing and opens no give dialog (R27)", async () => {
    const { repo } = await world();
    const item = await giveViec(browser, repo, "Parked then changed", { kind: "agent", id: "a2" }, "backlog");
    const q = await askToLeave(item.key);
    // another window closes the Việc after the board read it: the move is made on a status and a revision the host no longer holds
    await call(browser, "host_item_move", { args: { id: item.id, to: "cancelled", shownStatus: "backlog", shownRev: item.rev } });
    const hostWords = await refused(browser, "host_item_move", { args: { id: item.id, to: "todo", shownStatus: "backlog", shownRev: item.rev } });
    expect(hostWords.message).to.be.a("string").and.not.equal("");
    const plain = (await buttonsOf(q)).find((b) => b.name.startsWith("Chuyển") && !b.name.startsWith("Chuyển và giao"));
    await click(browser, `${q}//button[normalize-space(.)="${plain!.name}"]`);
    await gone("the refusal line", 20000, async () => (await textOf(browser, '//*[@data-testid="viec-view"]')).includes(hostWords.message));
    expect(
      (await call(browser, "host_item_list", { args: {} })).items.find((i: any) => i.id === item.id).status,
      "the refused move changed nothing: the Việc is as the other window left it",
    ).to.equal("cancelled");
    expect(await exists(browser, '//*[@data-testid="viec-give-dialog"]'), "no give dialog opened").to.equal(false);
  });

  // ---- Settings > Framework: "Đội và phòng ban" and "Cách dùng quy trình" (V2-7)
  const openPart = async (part: string) => {
    await click(browser, '//button[@aria-label="Cài đặt" or @title="Cài đặt"]');
    await click(browser, `${labelled("Mục cài đặt")}//button[starts-with(normalize-space(.), "Framework")]`);
    await click(browser, `${labelled("Phần của Framework")}//button[starts-with(normalize-space(.), "${part}")]`);
  };
  /** The radio of a group of agents (the lead) and the box of a group of members, by the agent's name: a click on the label reaches the control. */
  const radio = (group: string, name: string) =>
    click(browser, `//*[@role="radiogroup"][@aria-label="${group}"]//label[contains(normalize-space(.), "${name}")]`);
  const member = (name: string) => click(browser, `//fieldset[legend[normalize-space(.)="Thành viên"]]//label[contains(normalize-space(.), "${name}")]`);
  const save = async () => click(browser, '//button[normalize-space(.)="Lưu"]');
  const list = (name: string) => `//*[@aria-label="${name}"]`;

  it("a create of a department, an Đội and a use through Settings lists each with its state words and its version, after a reload too (R15)", async () => {
    const repo = tempRepo("r15");
    await seedAgents(browser, ["a1", "a2"], { runtime: "fake" });
    await saveWorkflow(browser, "wf-org", "a1", "{{task}}");
    await openPart("Đội và phòng ban");

    await click(browser, '//button[normalize-space(.)="Phòng ban mới"]');
    await setValue(browser, fieldOf("Tên"), "Hạ tầng");
    await radio("Người đứng đầu", "Agent a1");
    await save();
    const dept = await until("the department", 20000, async () => (await call(browser, "host_department_list")).departments[0]);
    expect([dept.name, dept.lead, dept.version]).to.deep.equal(["Hạ tầng", "a1", 1]);

    await click(browser, '//button[normalize-space(.)="Đội mới"]');
    await setValue(browser, fieldOf("Tên"), "Đội Alpha");
    await member("Agent a1");
    await member("Agent a2");
    await radio("Trưởng nhóm", "Agent a1");
    await choose(browser, "Phòng ban", "Hạ tầng");
    await save();
    const team = await until("the Đội", 20000, async () => (await call(browser, "host_team_list")).teams[0]);
    expect([team.name, team.lead, team.members.sort(), team.department, team.version]).to.deep.equal(["Đội Alpha", "a1", ["a1", "a2"], dept.id, 1]);

    await openPart("Cách dùng quy trình");
    await click(browser, '//button[normalize-space(.)="Cách dùng mới"]');
    await choose(browser, "Phòng ban", "Hạ tầng");
    await choose(browser, "Đội", "Đội Alpha");
    await choose(browser, "Quy trình", "Flow wf-org");
    await setValue(browser, fieldOf("Thư mục 1"), repo);
    await save();
    const use = await until("the use", 20000, async () => (await uses())[0]);
    expect([use.department, use.team, use.workflow, use.folders.map((f: any) => f.path), use.version]).to.deep.equal([dept.id, team.id, "wf-org", [repo], 1]);

    // a reload: the three are listed, and the member shows the host's word
    await reloadPage(browser);
    await openPart("Đội và phòng ban");
    const deptText = await until("the department listed", 20000, async () => textOf(browser, list("Hạ tầng")));
    const teamText = await until("the Đội listed", 20000, async () => textOf(browser, list("Đội Alpha")));
    expect(deptText).to.include("Hạ tầng");
    expect(teamText, "the Đội with the host's word for a member").to.include("Sẵn sàng");
    expect(teamText).to.match(/(Phiên bản|version) 1/i);
    await openPart("Cách dùng quy trình");
    const useText = await until("the use listed", 20000, async () => textOf(browser, '//*[@aria-label="Cách dùng quy trình"]//article'));
    expect(useText).to.include("Phiên bản 1");
  });
});
