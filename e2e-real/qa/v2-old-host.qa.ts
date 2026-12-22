/**
 * V2-9 QA, class B (IKE-354 rows R1, R2, R5, R6, R7, R8): the HEAD host and Desktop against an older host. Not a CI test: it is outside
 * `e2e-real/*.spec.ts` because it needs a local older host binary, named by the environment:
 *   OLD_HOST_BIN   an `iketerm-host` of v0.0.20 (R1, R2, R5, R6, R7), e.g. /Applications/ikeTerm.app/Contents/MacOS/iketerm-host (read only, never launched as the app)
 *   V24_HOST_BIN   an `iketerm-host` built at the commit of V2-4's store step 36 (R8)
 * A part with its variable unset is skipped. macOS or Linux (`sqlite3`, `ps`); run under a home folder of its own, never the real one:
 * `HOME=$(mktemp -d) APP_BINARY_PATH=<debug binary with the webdriver feature> OLD_HOST_BIN=... V24_HOST_BIN=... npx mocha --no-config --node-option experimental-strip-types --exit --timeout 600000 e2e-real/qa/v2-old-host.qa.ts [--grep R5]`
 * Every older host is started with `run --data-dir <folder under this HOME>` and ended by its own pid.
 */
import { expect } from "chai";
import { execFileSync, spawn, type ChildProcess } from "child_process";
import { createHash } from "crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync } from "fs";
import { homedir, userInfo } from "os";
import { join } from "path";
import { alive, closeApp, dataDir, hostInfo, openApp, reset, stopHost, until } from "../session.ts";
import {
  call,
  click,
  exists,
  giveViec,
  labelled,
  openRoles,
  openViecView,
  reloadPage,
  removeTempFolders,
  saveDepartment,
  seedAgents,
  setValue,
  tempRepo,
  textOf,
  useVietnamese,
  watchIpc,
  ipcSeen,
} from "../v2.ts";

const OLD = process.env.OLD_HOST_BIN ?? "";
const V24 = process.env.V24_HOST_BIN ?? "";

/** Never against the developer's own data: a home folder of its own (or CI). */
function requireForeignHome() {
  if (!process.env.CI && homedir() === userInfo().homedir) throw new Error("run this under a HOME of its own (HOME=$(mktemp -d))");
}

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
// `immutable=1`: a read-only connection to a store in WAL mode with no -shm cannot open it, and this read must not make a -shm of its own. The test
// checkpoints the copy first (below) so that no -wal holds a row, and asserts that no -wal or -shm is left after the older host.
const sqlite = (db: string, sql: string) => execFileSync("sqlite3", ["-readonly", "-json", `file:${db}?immutable=1`, sql], { encoding: "utf8" }).trim();

/** What a store says of itself: the reads the refusal must leave equal. */
function readStore(dir: string) {
  const db = join(dir, "host.db");
  return {
    sha: sha256(db),
    userVersion: sqlite(db, "PRAGMA user_version;"),
    master: sqlite(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name;"),
    floor: sqlite(db, "SELECT step, floor FROM store_floor ORDER BY step;"),
    items: sqlite(db, "SELECT * FROM work_items ORDER BY id;"),
  };
}

const logLines = (dir: string): any[] => {
  const d = join(dir, "events");
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .sort()
    .flatMap((f) =>
      readFileSync(join(d, f), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
};

/** Starts `bin run --data-dir dir` with its output in a file of its own; gives the child once it wrote its `host.json` (or ended). */
async function startHost(bin: string, dir: string, out: string): Promise<{ child: ChildProcess; exited: () => number | null }> {
  mkdirSync(dir, { recursive: true });
  const fd = openSync(out, "a");
  const child = spawn(bin, ["run", "--data-dir", dir], { stdio: ["ignore", fd, fd], env: { ...process.env, HOME: homedir() } });
  let code: number | null = null;
  child.on("exit", (c) => (code = c ?? -1));
  await until("the older host to write host.json", 30000, () => {
    if (code !== null) return true;
    try {
      return JSON.parse(readFileSync(join(dir, "host.json"), "utf8")).pid === child.pid;
    } catch {
      return false;
    }
  });
  return { child, exited: () => code };
}

/** Opens the dialog of a new Việc: the button is pressed again until the dialog is there (the view may still be reading the host). */
async function openNewViec(browser: any): Promise<string> {
  const dialog = '//*[@role="dialog"]';
  await until("the dialog of a new Việc", 40000, async () => {
    if (await exists(browser, dialog)) return true;
    const button = '//*[@data-testid="viec-view"]//button[normalize-space(.)="Việc mới…"]';
    if (await exists(browser, button))
      await browser.execute((x: string) => (document.evaluate(x, document, null, 9, null).singleNodeValue as HTMLElement).click(), button);
    await browser.pause(700);
    return exists(browser, dialog);
  });
  return dialog;
}

const endHost = async (child: ChildProcess | undefined) => {
  if (!child?.pid) return;
  try {
    process.kill(child.pid, "SIGTERM");
  } catch {
    return;
  }
  await until("the older host to end", 20000, () => !alive(child.pid!)).catch(() => {
    try {
      process.kill(child.pid!, "SIGKILL");
    } catch {
      // gone
    }
  });
};

describe("V2-9 class B: R1 and R2, an older host against the newest store", function () {
  this.timeout(600000);
  let browser: any;
  let scratch = "";
  let child: ChildProcess | undefined;

  before(function () {
    if (!OLD || !existsSync(OLD)) this.skip();
    requireForeignHome();
  });
  after(() => {
    removeTempFolders();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });
  afterEach(async () => {
    await endHost(child);
    if (browser) await closeApp(browser);
    browser = null;
    await stopHost();
  });

  it("an older host refuses a store of a newer step by host.db_failed, leaves the file as it was, and serves no item. event; the typed assignee stays (R1, R2)", async () => {
    await reset();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await useVietnamese(browser);
    const repo = tempRepo("r1");
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    const item = await giveViec(browser, repo, "Names a1", { kind: "agent", id: "a1" });
    expect(item.assigneeTarget.kind, "a Việc with a typed assignee").to.equal("agent");
    await closeApp(browser);
    browser = null;
    const pid = hostInfo()!.pid;
    await stopHost();
    await until("the HEAD host to end", 15000, () => !alive(pid));

    // the copy, with -wal and -shm; no socket, lock or host.json of the first host
    scratch = mkdtempSync(join(homedir(), "ikt-b-"));
    const copy = join(scratch, "copy");
    cpSync(dataDir, copy, { recursive: true, filter: (s) => !/host\.(sock|lock|json)$/.test(s) });
    // what a clean end of the first host does: the log of the WAL is folded into host.db (a SIGTERM end leaves it in the -wal; the older host's open of
    // such a store folds it in too, which changes the bytes of host.db and not one row; see the report)
    execFileSync("sqlite3", [join(copy, "host.db"), "PRAGMA wal_checkpoint(TRUNCATE);"], { stdio: "ignore" });
    expect(existsSync(join(copy, "host.db-wal")) && statSync(join(copy, "host.db-wal")).size, "the copy's WAL is folded in").to.not.be.greaterThan(0);
    const before = readStore(copy);
    const headVersion = Number(JSON.parse(before.userVersion)[0].user_version);
    expect(headVersion, "the store of the HEAD host is at a step").to.be.greaterThan(28);
    expect(JSON.parse(before.items)[0].assignee_kind, "the copy holds the typed assignee").to.equal("agent");

    const itemEventsBefore = logLines(copy).filter((l) => String(l.type).startsWith("item.")).length;
    expect(itemEventsBefore, "the copied log holds the HEAD host's own item. event of the Việc made").to.be.greaterThan(0);
    const started = await startHost(OLD, copy, join(scratch, "old.out"));
    child = started.child;
    const failed = await until("host.db_failed in the older host's log", 30000, () => logLines(copy).find((l) => l.type === "host.db_failed"));
    const message = String(failed.data?.message ?? failed.message ?? JSON.stringify(failed));
    console.log(`      R1 log: ${message.slice(0, 160)}`);
    const m = /newer than this host knows \((\d+)\)/.exec(message);
    expect(m, `the refusal says the store is newer than the host knows: ${message.slice(0, 120)}`).to.not.equal(null);
    expect(Number(m![1]), "M, the step the older host knows, is below the store's user_version").to.be.lessThan(headVersion);

    // let the host serve for a moment (it stays up with no store): then it ends by pid and the store is read again
    await endHost(child);
    child = undefined;
    const left = readdirSync(copy).filter((f) => /^host\.db-(wal|shm)$/.test(f));
    expect(left, "the older host left no -wal or -shm of its own (it wrote nothing)").to.deep.equal([]);
    const after = readStore(copy);
    expect(after.userVersion, "user_version equal").to.equal(before.userVersion);
    expect(after.master, "sqlite_master equal").to.equal(before.master);
    expect(after.floor, "store_floor equal").to.equal(before.floor);
    expect(after.sha, "SHA-256 of host.db equal").to.equal(before.sha);
    // R2: the typed assignee columns are the copy's, and the older host served no item. event
    expect(after.items, "work_items equal, typed assignee included").to.equal(before.items);
    expect(logLines(copy).filter((l) => String(l.type).startsWith("item.")).length, "the older host added no item. event to the log").to.equal(
      itemEventsBefore,
    );
  });
});

describe("V2-9 class B: R5, R6, R7, the HEAD Desktop on a v0.0.20 host", function () {
  this.timeout(600000);
  let browser: any;
  let child: ChildProcess | undefined;

  before(async function () {
    if (!OLD || !existsSync(OLD)) this.skip();
    requireForeignHome();
    await reset();
    const out = join(homedir(), "old-host.out");
    const started = await startHost(OLD, dataDir, out);
    child = started.child;
    expect(started.exited(), "the older host runs").to.equal(null);
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await useVietnamese(browser);
    const pid = hostInfo()!.pid;
    console.log(
      `      R5 host: the Desktop joined pid ${pid === child.pid ? "of the older host (joined)" : "that is NOT the older host (" + pid + " vs " + child.pid + ")"}`,
    );
    expect(pid, "the HEAD app joined the running older host instead of starting its own").to.equal(child.pid);
  });
  after(async () => {
    if (browser) await closeApp(browser);
    await endHost(child);
    await stopHost();
    removeTempFolders();
  });

  it("the Roles screen has no definition section, no notice, no button and no message, and a Role still saves (R5)", async () => {
    await openRoles(browser);
    await until("the Roles screen", 20000, () => exists(browser, '//button[normalize-space(.)="Lưu role"]'));
    // the section reads the host first ("Đang đọc định nghĩa agent…") and hides when the host answers that it has no definitions (AC187): wait for the read to end
    await until(
      "the definitions read to end",
      30000,
      async () => !(await browser.execute(() => document.body.innerText)).includes("Đang đọc định nghĩa agent"),
    );
    await browser.pause(1000);
    const screen = await browser.execute(() => document.body.innerText);
    for (const word of [
      "Định nghĩa agent",
      "Chưa có trên host",
      "Khớp host",
      "Khác host",
      "Đưa lên host",
      "Cho Sẵn sàng",
      "Lưu định nghĩa",
      "mất duyệt",
      "Tạm dừng",
    ]) {
      expect(screen, `the old Roles screen has no "${word}"`).to.not.include(word);
    }
    expect(await exists(browser, labelled("Định nghĩa agent"))).to.equal(false);
    // a Role control: the instruction is changed and saved, and it is still there after the page is read again
    const mark = `Saved by R5 ${Date.now()}`;
    await setValue(browser, '(//label[normalize-space(text()[1])="Chỉ dẫn"]//textarea | //*[@id=(//label[normalize-space(.)="Chỉ dẫn"]/@for)])[1]', mark);
    await click(browser, '//button[normalize-space(.)="Lưu role"]');
    await reloadPage(browser);
    await openRoles(browser);
    await until("the saved instruction", 20000, async () =>
      (await browser.execute(() => [...document.querySelectorAll("textarea")].map((t) => (t as HTMLTextAreaElement).value).join("\n"))).includes(mark),
    );
  });

  it("Settings Framework lists no Đội và phòng ban and no Cách dùng quy trình, and the Việc dialog has the Người làm text box and no picker (R6)", async () => {
    await reloadPage(browser);
    await click(browser, '//button[@aria-label="Cài đặt" or @title="Cài đặt"]');
    await click(browser, `${labelled("Mục cài đặt")}//button[starts-with(normalize-space(.), "Framework")]`);
    const parts = await until("the parts of Framework", 20000, () => textOf(browser, labelled("Phần của Framework")));
    console.log(`      R6 parts of Framework: ${parts.replace(/\s+/g, " | ")}`);
    expect(parts).to.not.include("Đội và phòng ban");
    expect(parts).to.not.include("Cách dùng quy trình");
    await reloadPage(browser);
    await openViecView(browser);
    const dialog = await openNewViec(browser);
    // the host's lists answered no (too old), so the box stays; wait until the text box is there, then read that no picker came
    await until("the Người làm text box", 20000, () => exists(browser, `${dialog}//label[starts-with(normalize-space(.), "Người làm")]//input`));
    await browser.pause(1500);
    expect(await exists(browser, `${dialog}//*[@role="group"][@aria-label="Người nhận"]`), "no picker 'Người nhận'").to.equal(false);
    expect(await textOf(browser, dialog)).to.include("Người làm");
    await browser.keys(["Escape"]);
  });

  it("the layout switch of the Agents view lists no Bảng agent (R7)", async () => {
    await reloadPage(browser);
    await click(browser, `${labelled("Chế độ xem")}//button[normalize-space(.)="Agents"]`);
    const layouts = await until("the layout switch", 20000, () => textOf(browser, labelled("Cách xem")));
    console.log(`      R7 layouts: ${layouts.replace(/\s+/g, " | ")}`);
    expect(layouts, "the switch is there and lists Việc").to.include("Việc");
    expect(layouts).to.not.include("Bảng agent");
  });
});

describe("V2-9 class B: R8, the HEAD Desktop on a host of V2-4 (store step 36)", function () {
  this.timeout(600000);
  let browser: any;
  let child: ChildProcess | undefined;

  before(async function () {
    if (!V24 || !existsSync(V24)) this.skip();
    requireForeignHome();
    await reset();
    const started = await startHost(V24, dataDir, join(homedir(), "v24-host.out"));
    child = started.child;
    expect(started.exited(), "the V2-4 host runs").to.equal(null);
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await useVietnamese(browser);
    expect(hostInfo()!.pid, "the HEAD app joined the running V2-4 host instead of starting its own").to.equal(child.pid);
  });
  after(async () => {
    if (browser) await closeApp(browser);
    await endHost(child);
    await stopHost();
    removeTempFolders();
  });

  it("a typed assignee written to a host without item_assignee shows the one line, returns the text box with the values kept, and the Việc board and detail keep working (R8)", async () => {
    const repo = tempRepo("r8");
    await seedAgents(browser, ["a1"], { runtime: "fake" });
    await saveDepartment(browser, "Phong 1", "a1");
    await call(browser, "host_item_create", { args: { title: "Old one", type: "task", status: "todo", repo, assignee: "ana" } });
    await reloadPage(browser);
    await openViecView(browser);
    await watchIpc(browser);
    const dialog = await openNewViec(browser);
    const group = `${dialog}//*[@role="group"][@aria-label="Người nhận"]`;
    await until("the picker of the first read (it shows once)", 30000, () => exists(browser, group));
    await click(browser, `${group}//label[normalize-space(.)="Agent"] | ${group}//button[normalize-space(.)="Agent"]`);
    await click(browser, `${dialog}//label[@data-slot="radio-card"][contains(normalize-space(.), "Agent a1")]`);
    await setValue(browser, `${dialog}//label[normalize-space(.)="Tiêu đề"]//input`, "Việc mới R8");
    await until(
      "the title to be in the field",
      10000,
      async () =>
        (await browser.execute(
          (x: string) => (document.evaluate(x, document, null, 9, null).singleNodeValue as HTMLInputElement).value,
          `${dialog}//label[normalize-space(.)="Tiêu đề"]//input`,
        )) === "Việc mới R8",
    );
    await click(browser, `${dialog}//button[normalize-space(.)="Lưu"]`);
    const text = await until("the one line of the host's own words", 20000, async () => {
      const t = await textOf(browser, dialog);
      return t.includes("host này chưa có người nhận có kiểu") ? t : null;
    });
    expect(text, "the line is the forward's").to.include("dừng các terminal rồi mở lại ikeTerm để chạy host mới");
    expect(text.split("host này chưa có người nhận có kiểu").length - 1, "one line").to.equal(1);
    expect(await exists(browser, group), "the picker is off").to.equal(false);
    const box = `${dialog}//label[starts-with(normalize-space(.), "Người làm")]//input`;
    await until("the text box", 20000, () => exists(browser, box));
    expect(
      await browser.execute((x: string) => (document.evaluate(x, document, null, 9, null).singleNodeValue as HTMLInputElement).value, box),
      "the box is empty on a create",
    ).to.equal("");
    expect(
      await browser.execute(
        (x: string) => (document.evaluate(x, document, null, 9, null).singleNodeValue as HTMLInputElement).value,
        `${dialog}//label[normalize-space(.)="Tiêu đề"]//input`,
      ),
      "the title is kept",
    ).to.equal("Việc mới R8");
    const creates = (await ipcSeen(browser)).filter((c) => c.cmd === "host_item_create").length;
    expect(creates, "the typed write went out once and nothing again by itself").to.equal(1);
    expect(await exists(browser, '//*[@data-testid="viec-not-ready"]'), "the Việc caps did not go to none").to.equal(false);

    // the text box saves as text; the host takes it
    await setValue(browser, box, "ana");
    await click(browser, `${dialog}//button[normalize-space(.)="Lưu"]`);
    await until("the Việc made with the name", 20000, async () =>
      (await call(browser, "host_item_list", { args: {} })).items.find((i: any) => i.title === "Việc mới R8" && i.assignee === "ana"),
    );
    // the board and the detail still load
    const made = (await call(browser, "host_item_list", { args: {} })).items.find((i: any) => i.title === "Việc mới R8");
    await until("the card on the board", 20000, () => exists(browser, `//*[@data-testid="viec-card"][@data-id="${made.id}"]`));
    await browser.execute(
      (key: string) =>
        (document.querySelector(`[aria-label="Thao tác của ${key}"]`) as HTMLElement).dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }),
        ),
      made.key,
    );
    await click(browser, '//*[@role="menuitem"][normalize-space(.)="Mở chi tiết"]');
    await until("the detail", 20000, () => exists(browser, '//*[@data-testid="viec-detail"]'));
    expect(await textOf(browser, '//*[@data-testid="viec-detail"]')).to.include("Việc mới R8");
  });
});
