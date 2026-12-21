/**
 * V2-9 QA on the real app, the rows that need this Mac (IKE-354 rows R19, R20, R28 and R29). Not a CI test: it is outside `e2e-real/*.spec.ts`, so the
 * manual workflow never runs it, and it needs macOS (`hdiutil`, a case-insensitive volume) and `sqlite3`. No `claude` runs: the agents have the `fake`
 * runtime. Run it under a home folder of its own, one test at a time:
 * `HOME=$(mktemp -d) APP_BINARY_PATH=<debug binary with the webdriver feature> npx mocha --no-config --node-option experimental-strip-types --exit --timeout 600000 e2e-real/qa/v2-local.qa.ts --grep <name>`
 */
import { expect } from "chai";
import { execFileSync } from "child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, symlinkSync } from "fs";
import { join } from "path";
import { closeApp, dataDir, events, hostInfo, openApp, reset, stopHost, until } from "../session.ts";
import {
  attempt,
  call,
  click,
  giveViec,
  labelled,
  openViecView,
  reloadPage,
  removeTempFolders,
  saveDepartment,
  saveWorkflow,
  seedAgents,
  tempFolder,
  tempRepo,
  useVietnamese,
} from "../v2.ts";

const OK_RUN = JSON.stringify([
  { event: "started", runtime_session: "s-local" },
  { event: "finished", outcome: "succeeded", result: JSON.stringify({ summary: "fine", findings: [], trace: {} }) },
]);

describe("V2-9 QA on the real app, on this Mac", function () {
  this.timeout(600000);
  let browser: any;

  before(function () {
    if (process.platform !== "darwin") this.skip();
  });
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

  /** A department and a use of an ikeTerm workflow over `folder`, with the agent `a1` available under the `fake` runtime. */
  const useOver = async (folder: string) => {
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    await saveWorkflow(browser, "wf-local", "a1", OK_RUN);
    const dept = await saveDepartment(browser, "Phong 1", "a1");
    const made = await call(browser, "host_workflow_use_save", { args: { version: 0, department: dept.id, workflow: "wf-local", folders: [folder] } });
    return made.workflowUse;
  };
  const start = (use: any, cwd: string) =>
    attempt(browser, "wfrun_start", { start: { workflow: "wf-local", workflowUse: use.id, task: "Check the folder", cwd, runtime: "fake" } });
  const ends = (id: string) => until("the run to end", 60000, async () => (await call(browser, "wfrun_get", { id })).state !== "running");

  it("on macOS a spelling of the folder in another case is refused unless the system gives back the stored case, and the stored case starts (R19)", async () => {
    const repo = tempRepo("r19");
    const use = await useOver(repo);
    const stored = use.folders[0].path;
    expect(stored).to.equal(repo);

    const ok = await start(use, repo);
    expect(ok.err, JSON.stringify(ok.err)).to.equal(undefined);
    await ends(ok.ok.id);

    // the whole path in upper case: the same folder on a volume that ignores case
    const other = repo.toUpperCase();
    expect(other).to.not.equal(repo);
    const same = existsSync(other) && realpathSync.native(other) === repo;
    const r = await start(use, other);
    if (same) {
      // the system gives the stored case back for this spelling (`realpath`): the spec allows a start then, and only then
      expect(r.err, "the system gives the stored case back for this spelling, so the spec allows the start: it is not refused").to.equal(undefined);
      await ends(r.ok.id);
    } else {
      expect(r.err, "a spelling the system does not turn back to the stored case is refused").to.not.equal(undefined);
    }
    console.log(`      R19 observed: other case answered ${r.err ? `refused (${r.err.code})` : "a run"}; realpath of it is the stored case: ${same}`);
  });

  it("a link swapped in after the save, in place of a subfolder of the approved folder, matches nothing (R20, the link)", async () => {
    const repo = tempRepo("r20l");
    const outside = tempFolder("r20l-outside");
    mkdirSync(join(repo, "sub"));
    mkdirSync(join(repo, "real"));
    const use = await useOver(repo);
    const fine = await start(use, join(repo, "real"));
    expect(fine.err, JSON.stringify(fine.err)).to.equal(undefined);
    await ends(fine.ok.id);
    rmSync(join(repo, "sub"), { recursive: true, force: true });
    symlinkSync(outside, join(repo, "sub"));
    const link = await start(use, join(repo, "sub"));
    expect(link.err, "a link swapped in after the save is refused").to.not.equal(undefined);
  });

  it("a cwd on a disk image mounted inside the approved folder starts, the image being a volume of its own: the stated limit of the canonical form, observed (R20, the mount)", async () => {
    const repo = tempRepo("r20m");
    const work = tempFolder("r20m-work");
    const dmg = join(work, "qa.dmg");
    const mount = join(repo, "img");
    const use = await useOver(repo);
    let attached = false;
    try {
      execFileSync("hdiutil", ["create", "-size", "4m", "-fs", "HFS+", "-volname", "iktqa", "-ov", dmg], { stdio: "ignore" });
      mkdirSync(mount);
      execFileSync("hdiutil", ["attach", dmg, "-mountpoint", mount, "-nobrowse", "-noverify", "-noautoopen"], { stdio: "ignore" });
      attached = true;
      expect(statSync(mount).dev, "the image is a volume of its own").to.not.equal(statSync(repo).dev);
      const image = await start(use, mount);
      // STATED LIMIT OBSERVED. Spec line 2389 ("stated limit"): the canonical form does not show a volume mounted inside the folder, so the start is
      // accepted. The row's wording expected a refusal; the EM kept the stated limit. The hardening ticket (placeholder IKE-355) will turn this
      // assertion round when the host checks the volume; until then this test fails the day the behaviour changes, so that the change is seen.
      expect(image.err, "stated limit (spec line 2389, hardening ticket IKE-355): a start under a mounted image is accepted today").to.equal(undefined);
      await ends(image.ok.id);
    } finally {
      try {
        if (attached) execFileSync("hdiutil", ["detach", mount, "-force"], { stdio: "ignore" });
      } catch (e) {
        console.log(`      R20 cleanup: hdiutil detach failed (${String(e).slice(0, 80)}); detach ${mount} by hand`);
      }
      rmSync(dmg, { force: true });
    }
  });

  it("a Role re-created under the id of a lost record and made available becomes the assignee of a Việc that still names that id, with no event and no alert (R28)", async () => {
    const repo = tempRepo("r28");
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    const item = await giveViec(browser, repo, "Names a1", { kind: "agent", id: "a1" });
    expect(item.assigneeTarget.state).to.equal("available");

    // the host is stopped, then the record is corrupted by SQL: the state read as a draft and the JSON broken
    await closeApp(browser);
    browser = null;
    const host = hostInfo()!.pid;
    await stopHost();
    await until("the host to end", 15000, () => {
      try {
        process.kill(host, 0);
        return false;
      } catch {
        return true;
      }
    });
    const db = join(dataDir, "host.db");
    execFileSync("sqlite3", [db, "UPDATE agent_defs SET state = 'draft', enforced = '{not json' WHERE role_id = 'a1';"]);

    // the host starts again with the app; the Role goes, and the Việc reads it as missing
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    // the unreadable record has one way out, a move to terminated, which seals a record whose state column says draft back to an empty draft (AC61, 16.8);
    // then its Role can be deleted and the record goes with it
    const listed = await call(browser, "host_agent_def_list");
    expect(
      listed.unreadable.map((u: any) => u.role),
      "the host lists the record it cannot read",
    ).to.deep.equal(["a1"]);
    await call(browser, "host_agent_def_move", { args: { role: "a1", version: listed.unreadable[0].version, to: "terminated" } });
    await call(browser, "role_delete", { id: "a1" });
    expect((await call(browser, "host_agent_def_list")).agents, "the record left with its Role").to.have.length(0);
    const read = async () => (await call(browser, "host_item_get", { args: { id: item.id } })).item.assigneeTarget;
    const gone = await read();
    expect([gone.kind, gone.id, gone.missing], "the Việc reads its target as missing").to.deep.equal(["agent", "a1", true]);

    // the Role is made again under the same id and made available: the Việc reads the new agent, and nothing says so
    const before = events().length;
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    const now = await until("the target to read the new agent", 20000, async () => {
      const t = await read();
      return t.state === "available" && !t.missing ? t : null;
    });
    expect(now.state).to.equal("available");
    const said = events()
      .slice(before)
      .filter((e) => /^item\.|assign|alert/i.test(e.type));
    expect(
      said.map((e) => e.type),
      "no event about the Việc or an alert follows",
    ).to.deep.equal([]);
    await openViecView(browser);
    expect(await browser.execute(() => document.querySelectorAll('[role="alert"]').length), "no alert on the Việc view").to.equal(0);
  });

  it("the Việc board opens on a store of 4,000 Việc: the time of the first page and of the first card is reported (R29, report only)", async () => {
    const repo = tempRepo("r29");
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    const t0 = Date.now();
    const made: { made: number; failed: number; firstError: string } = await browser.executeAsync(
      async (repoPath: string, total: number, done: (r: { made: number; failed: number; firstError: string }) => void) => {
        const invoke = (window as any).__TAURI_INTERNALS__.invoke;
        const out = { made: 0, failed: 0, firstError: "" };
        for (let from = 0; from < total; from += 25) {
          await Promise.all(
            Array.from({ length: Math.min(25, total - from) }, (_, k) =>
              invoke("host_item_create", { args: { title: `Viec ${from + k}`, type: "task", status: "todo", repo: repoPath } }).then(
                () => out.made++,
                (e: any) => {
                  out.failed++;
                  out.firstError ||= `${e?.code ?? ""} ${e?.message ?? e}`;
                },
              ),
            ),
          );
        }
        done(out);
      },
      repo,
      4000,
    );
    const createSecs = (Date.now() - t0) / 1000;
    let total = 0;
    let pages = 0;
    for (let before: string | undefined; pages < 40;) {
      const got = await call(browser, "host_item_list", { args: { limit: 200, ...(before ? { before } : {}) } });
      total += got.items.length;
      pages++;
      // a page is cut by its limit: the next one is asked `before` the id of the last Việc (`next` says only that a page was cut to fit one answer)
      if (got.items.length < 200) break;
      before = got.items.at(-1).id;
    }
    console.log(
      `      R29 made ${made.made}, refused ${made.failed}${made.firstError ? ` (first: ${made.firstError})` : ""}; host_item_list read ${total} in ${pages} page(s)`,
    );
    expect(made.made, `4,000 Việc created (first refusal: ${made.firstError})`).to.equal(4000);
    expect(total, "every Việc made is on the host").to.equal(4000);

    // the first page as the board asks it, then every page by the cursor, to see how the board reaches the rest
    const page = await browser.executeAsync(
      async (done: (r: { firstMs: number; first: number; firstNext: boolean; allMs: number; all: number; pages: number }) => void) => {
        const invoke = (window as any).__TAURI_INTERNALS__.invoke;
        const t = performance.now();
        const one = await invoke("host_item_board", { args: {} });
        const firstMs = performance.now() - t;
        const t2 = performance.now();
        let all = 0;
        let pages = 0;
        for (let before: string | undefined; pages < 40;) {
          const got = await invoke("host_item_board", { args: { limit: 200, ...(before ? { before } : {}) } });
          all += got.cards.length;
          pages++;
          if (got.cards.length < 200) break;
          before = got.cards.at(-1).item.id;
        }
        done({ firstMs, first: one.cards.length, firstNext: !!one.next, allMs: performance.now() - t2, all, pages });
      },
    );

    await browser.execute(() => {
      localStorage.setItem("iketerm.agentsLayout", "tasks");
      localStorage.setItem("iketerm.viecSeen", "1");
    });
    await reloadPage(browser);
    await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Agents"]`);
    const paintFrom = Date.now();
    await click(browser, `${labelled("Cách xem")}//button[normalize-space(.)="Việc"]`);
    await (await browser.$('//*[@data-testid="viec-card"]')).waitForExist({ timeout: 120000 });
    const paintMs = Date.now() - paintFrom;
    console.log(
      `      R29 report: 4000 Việc made in ${createSecs.toFixed(1)} s; host_item_list reads them in ${pages} pages of 200; host_item_board with no limit answers ${page.first} cards in ${page.firstMs.toFixed(0)} ms (next cursor: ${page.firstNext ? "yes" : "no"}); read by the cursor, 200 at a time: ${page.all} cards in ${page.pages} pages, ${page.allMs.toFixed(0)} ms; first card on screen ${paintMs} ms after the click`,
    );
  });
});
