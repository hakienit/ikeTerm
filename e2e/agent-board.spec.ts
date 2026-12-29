import { expect, test, type Locator, type Page } from "@playwright/test";
import { en } from "../src/lib/en";
import { callsTo, installTauri, setFake, type Fake } from "./mock";
import {
  AG,
  ID,
  PATH,
  WORKFLOWS,
  boardTab,
  boardWorld,
  cardEl,
  chooser,
  countSince,
  flat,
  giveBtn,
  giveDlg,
  grp,
  layouts,
  mark,
  onlyBoard,
  openAgents,
  openBoard,
  openViecLayout,
  ownName,
  question,
  readChooser,
  refresh,
  region,
  rowOf,
  running,
  since,
  START,
  teamList,
  toAgent,
  toTeam,
  toUse,
  trigger,
  v15,
  viec,
  viecOption,
  waitCount,
  waitMore,
  windowBtn,
} from "./board";
import { agent, answer, dept, hostRole, ikeUse, patchAgent, STATE_WORD, tabTo, team, type World } from "./org";

// V2-8 (IKE-350), docs/v2-agent-definitions-spec.md sections 25 (AC263 to AC290) and 26 (26.4, 26.6, 26.8, 26.12 name the tests required here). Written from the
// criteria and the contract of 26.1 decision 11 (aria-label "Giao Việc cho {tên}", a region per department, a list per Đội, a listbox "Việc", a dialog named by its
// title) before the screens exist, so a test may fail until they land. The words the spec fixes are written out; the ones it leaves to the screens (the name of the
// window buttons) are in `board.ts`, one edit each. Each test checks its recorded calls against its own allowlist (`onlyBoard`, 24.1 decision 12, Gate C): no start,
// no `workflowUse` key, no `hostId` on the figures, the workflow and the Role reads. A test that waits for a call waits with `expect.poll` and a deadline; no test counts
// reads where StrictMode may double them (a read count is compared with the same count taken before the act).

test.use({ timezoneId: "UTC" });

const W = {
  activity: "host này chưa báo hoạt động",
  figuresNote: "Số liệu cộng dồn của lần chạy headless; chưa có kết quả gần nhất.",
  noFigures: "chưa có số liệu",
  noRole: "Lượt giao này không có Role, nên không chạy dưới giới hạn của agent.",
  parked: "Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra.",
  notGiven: "Chuyển sang Chưa giao không tự giao Việc cho agent. Chỉ một quy tắc cột bạn đã duyệt mới có thể bắt đầu một lần chạy.",
  ruleArmed: "Cột Chưa giao có quy tắc đã duyệt: chuyển có thể bắt đầu một lần chạy.",
  ruleRow: "Cột Chưa giao có quy tắc (chưa bật lúc này): chuyển có thể bắt đầu một lần chạy khi quy tắc bật.",
  ownFlows: "Quy trình riêng của repo hiện đúng như repo định nghĩa; ikeTerm không ép trình tự.",
  hint: "Đừng dán khóa API, mật khẩu hay token vào đây.",
  atOpen: "theo lần đọc lúc mở",
  atClick: "theo lần đọc lúc bạn bấm",
};
const name = (id: string) => ownName(id);
const num = (n: number | string) => new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}([^\\d.]|$)`);
const rule = (state: string, over: Record<string, unknown> = {}) => ({
  repo: PATH.app,
  status: "todo",
  workflow: "feature-delivery",
  prompt: "go",
  rule: { permissions: { allow: ["Read"] }, limits: { maxSeconds: 60 } },
  state,
  ...over,
});
const toggle = (scope: Page | Locator, label: string) =>
  scope
    .getByRole("switch", { name: label, exact: true })
    .or(scope.getByRole("button", { name: label, exact: true }))
    .first();
const VIEW = (page: Page) => page.getByTestId("viec-view");
const column = (page: Page, status: string) => VIEW(page).getByRole("region", { name: status, exact: true });

/** Gives `key` to `target` from the board: the button of the target, the list, the Việc, "Giao". */
async function giveFromBoard(page: Page, target: string, key: string) {
  await giveBtn(page, target).click();
  await readChooser(page);
  await viecOption(page, `VIEC-${key}`).click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
}

// =====================================================================================================================================================
// The cap, the old view, the reads (AC263, AC264)

for (const [code, message] of [
  ["host_too_old", "this host has no agent definitions"],
  ["host_too_old", "un message totalement different"],
  ["not_local", "this is a remote host"],
] as const) {
  test(`the Agent Board follows the host's cap: ${code} (${message}) gives the Agents view as it is`, async ({ page }) => {
    await openAgents(page, boardWorld({ agentDefsError: { code, message } }));
    await expect(layouts(page)).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await countSince(page, 0, "host_agent_def_list")) > 0).toBe(true);
    // no layout, no notice and no message: the decision is on the code, so a changed message changes nothing
    await expect(boardTab(page)).toHaveCount(0);
    await expect(page.getByText(message)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("viec-view")).toBeVisible();
  });
}

test("the Agent Board follows the host's cap: no layout while the first read is going", async ({ page }) => {
  await openAgents(page, boardWorld({ agentDefsDelayMs: 2500 }));
  await expect(layouts(page)).toBeVisible({ timeout: 15_000 });
  await expect(boardTab(page)).toHaveCount(0);
  await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
});

test("the Agent Board follows the host's cap: forbidden shows the host's text, where to accept the Desktop, and a retry", async ({ page }) => {
  const message = "This Desktop is not accepted by the host yet.";
  await openAgents(page, boardWorld({ agentDefsError: { code: "forbidden", message } }));
  await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
  await boardTab(page).click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByText(/Desktop được nhận/)).toBeVisible();
  const retry = page.getByRole("button", { name: "Thử lại", exact: true });
  await expect(retry).toBeVisible();
  // a retry reads again and, once the host accepts the Desktop, shows the groups
  const before = await mark(page);
  await setFake(page, { agentDefsError: undefined });
  await retry.click();
  await waitMore(page, before, "host_agent_def_list", 0);
  await expect(region(page, "Kỹ thuật")).toBeVisible();
  await onlyBoard(page, []);
});

for (const code of ["no_host", "proto_mismatch", "internal"]) {
  test(`the Agent Board follows the host's cap: ${code} shows one line with a retry and no groups`, async ({ page }) => {
    await openAgents(page, boardWorld({ agentDefsError: { code, message: `the host said ${code}` } }));
    await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
    await boardTab(page).click();
    await expect(page.getByText(`the host said ${code}`).or(page.getByRole("alert")).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Thử lại", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Kỹ thuật", exact: true })).toHaveCount(0);
  });
}

test("a host with agent definitions and no Đội shows one group, Chưa thuộc Đội, and no error, even after Làm mới", async ({ page }) => {
  await openBoard(page, boardWorld({ teams: undefined, departments: undefined }));
  await expect(region(page, "Chưa thuộc Đội")).toBeVisible();
  await expect(rowOf(region(page, "Chưa thuộc Đội"), name(AG.avail))).toBeVisible();
  await expect(page.getByRole("region", { name: "Kỹ thuật", exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  for (let i = 0; i < 2; i++) {
    const before = await mark(page);
    await refresh(page).click();
    await waitMore(page, before, "host_agent_def_list", 0);
    await waitMore(page, before, "host_team_list", 0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(region(page, "Chưa thuộc Đội")).toBeVisible();
  }
});

const READS = ["host_agent_def_list", "role_list", "host_team_list", "host_department_list", "host_workflow_use_list", "eval_stats", "host_item_board"];
const snap = async (page: Page) => Object.fromEntries(await Promise.all(READS.map(async (c) => [c, await countSince(page, 0, c)])));

test("the Agent Board reads on open and on click, and never by itself", async ({ page }) => {
  await page.clock.install();
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "doing", toAgent(AG.avail2)), viec(2, "todo")] } }));
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail2))).toBeVisible();
  // settled: the counts stop growing before the clock moves (a read that is still answering is not "by itself")
  let last = JSON.stringify(await snap(page));
  await expect
    .poll(async () => {
      const now = JSON.stringify(await snap(page));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  const opened = await snap(page);
  // no timer, no event: a minute and more of the page's clock reads nothing; no 5 second probe of the board (`limit: 1`)
  await page.clock.runFor(61_000);
  expect(await snap(page)).toEqual(opened);
  expect((await since(page, 0, "host_item_board")).filter((c) => c.args?.args?.limit === 1)).toEqual([]);
  // on the owner's click: every list of the pass is read again, as a first read
  const clicked = await mark(page);
  await refresh(page).click();
  for (const c of ["host_agent_def_list", "host_team_list", "host_department_list", "host_workflow_use_list", "eval_stats", "host_item_board"])
    await waitMore(page, clicked, c, 0);
  let again = JSON.stringify(await snap(page));
  await expect
    .poll(async () => {
      const now = JSON.stringify(await snap(page));
      const same = now === again;
      again = now;
      return same;
    })
    .toBe(true);
  const afterClick = await snap(page);
  await page.clock.runFor(61_000);
  expect(await snap(page)).toEqual(afterClick);
  await onlyBoard(page, []);
});

test("the Agent Board reads again after a write it makes, and that write is the only one", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "doing", toAgent(AG.avail2)), viec(2, "todo")] } }));
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeEnabled();
  const wrote = await mark(page);
  await giveFromBoard(page, name(AG.avail2), "2");
  await waitCount(page, wrote, "host_item_edit", 1);
  for (const c of ["host_agent_def_list", "eval_stats", "host_item_board"]) await waitMore(page, wrote, c, 0);
  await onlyBoard(page, ["host_item_edit"], wrote);
});

test("an older answer never replaces a newer one: a late figures answer arrives after the newer window's", async ({ page }) => {
  await page.clock.install();
  const at = (runs: number) => [grp(AG.avail, { runs, succeeded: 1, failed: 1, costUsd: 1.23, costed: 2 })];
  await openBoard(page, boardWorld({ evals: { role: at(30) }, evalsByDays: { 7: { role: at(17) }, 90: { role: at(97) } } }));
  const row = rowOf(teamList(page, "Đội Alpha"), name(AG.avail));
  await expect(row).toContainText(num(30));
  // the 7 day read is answered 1.5 s late, the 90 day read at once: 97 stays on screen when the late 17 arrives
  await setFake(page, { evalsDelays: [1500] });
  await windowBtn(page, 7).click();
  await windowBtn(page, 90).click();
  await expect(row).toContainText(num(97));
  await page.clock.runFor(2_000);
  await expect(row).toContainText(num(97));
  await expect(row).not.toContainText(num(17));
  const days = (await since(page, 0, "eval_stats")).map((c) => c.args.days);
  expect(days).toEqual(expect.arrayContaining([7, 90]));
});

// =====================================================================================================================================================
// The board: groups, names, states (AC265 to AC269)

test("groups follow the host: departments in its order, then Ngoài phòng ban, then Chưa thuộc Đội", async ({ page }) => {
  await openBoard(
    page,
    boardWorld({
      departments: [dept(), dept({ id: ID.dept2, name: "Hạ tầng", lead: AG.avail2 })],
      teams: [
        team(),
        team({ id: ID.team2, name: "Đội Beta", department: ID.dept2, members: [AG.avail2], lead: AG.avail2 }),
        team({ id: ID.team3, name: "Đội Mồ côi", department: undefined, members: [AG.terminated], lead: AG.terminated }),
      ],
    }),
  );
  await expect(region(page, "Chưa thuộc Đội")).toBeVisible();
  const order = await page.getByRole("region").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const ours = order.filter((n) => ["Kỹ thuật", "Hạ tầng", "Ngoài phòng ban", "Chưa thuộc Đội"].includes(n ?? ""));
  expect(ours).toEqual(["Kỹ thuật", "Hạ tầng", "Ngoài phòng ban", "Chưa thuộc Đội"]);
  await expect(teamList(region(page, "Kỹ thuật"), "Đội Alpha")).toBeVisible();
  await expect(teamList(region(page, "Hạ tầng"), "Đội Beta")).toBeVisible();
  await expect(teamList(region(page, "Ngoài phòng ban"), "Đội Mồ côi")).toBeVisible();
  // the agents of no Đội: the ones no team lists
  await expect(rowOf(region(page, "Chưa thuộc Đội"), name(AG.draft))).toBeVisible();
  await onlyBoard(page, []);
});

test("an agent shows the host's Role name, never the Desktop's own copy of the Role", async ({ page }) => {
  const own = hostRole(AG.avail, { name: "Chủ sản phẩm của host" });
  await openBoard(page, boardWorld({ hostRoles: [own, ...["ba", "ux", "sa", "tl", "dev", "qa", "tester"].map((id) => hostRole(id))] }));
  const row = rowOf(teamList(page, "Đội Alpha"), "Chủ sản phẩm của host");
  await expect(row).toBeVisible();
  await expect(giveBtn(page, "Chủ sản phẩm của host").first()).toBeVisible();
  // the Desktop's seed Role of the same id has another name: it is not shown anywhere on the board
  await expect(page.getByText(name(AG.avail), { exact: true })).toHaveCount(0);
});

test("an agent is shown by its id when the host's Roles cannot be read", async ({ page }) => {
  await openBoard(page, boardWorld({ roleFailAlways: { role_list: "disk full" } }));
  await expect(rowOf(teamList(page, "Đội Alpha"), new RegExp(`^${AG.avail}`))).toBeVisible();
  await expect(giveBtn(page, AG.avail).first()).toBeVisible();
});

test("an agent in two Đội appears under each, counts once, and says it belongs to another", async ({ page }) => {
  await openBoard(
    page,
    boardWorld({
      teams: [team(), team({ id: ID.team2, name: "Đội Beta", members: [AG.avail2, AG.terminated], lead: AG.avail2 })],
      viec: { cards: [viec(1, "doing", toAgent(AG.avail2))] },
    }),
  );
  const a = rowOf(teamList(page, "Đội Alpha"), name(AG.avail2));
  const b = rowOf(teamList(page, "Đội Beta"), name(AG.avail2));
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  // the same state and the same Việc in both places, and the line that says it
  for (const r of [a, b]) {
    await expect(r).toContainText(STATE_WORD.available);
    await expect(r).toContainText("còn thuộc 1 Đội khác");
    await expect(r).toContainText("VIEC-1");
  }
  await expect(giveBtn(page, name(AG.avail2))).toHaveCount(2);
  // a header that counts agents counts each agent once: po, ba, ux in Alpha and ba, dev in Beta make four in the department, not five
  await expect(region(page, "Kỹ thuật")).toContainText("4 agent");
  await expect(region(page, "Kỹ thuật")).not.toContainText("5 agent");
});

for (const [id, word] of [
  [AG.avail, STATE_WORD.available],
  [AG.paused, STATE_WORD.paused],
  [AG.draft, STATE_WORD.draft],
  [AG.configured, STATE_WORD.configured],
  [AG.terminated, STATE_WORD.terminated],
  [AG.mystery, STATE_WORD.unreadable],
] as const) {
  test(`an agent that is not available says so: ${word}`, async ({ page }) => {
    await openBoard(page, boardWorld());
    const row = rowOf(page, name(id));
    await expect(row).toContainText(word);
    if (id === AG.avail) {
      await expect(giveBtn(page, name(id)).first()).toBeEnabled();
    } else {
      // the action is off, with the state word as its visible reason (never by colour alone)
      await expect(giveBtn(page, name(id)).first()).toBeDisabled();
      await expect(row).toContainText(word);
    }
  });
}

test("a state the Desktop does not know reads không đọc được, and nothing computes a state", async ({ page }) => {
  await openBoard(page, boardWorld());
  await expect(rowOf(region(page, "Chưa thuộc Đội"), name(AG.mystery))).toContainText(STATE_WORD.unreadable);
  // a pause on the host is on the board after the next read, as the host says it
  await patchAgent(page, AG.avail2, { state: "paused" });
  await refresh(page).click();
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail2))).toContainText(STATE_WORD.paused);
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeDisabled();
});

test("unreadable and unnamed agents are shown, not hidden", async ({ page }) => {
  await openBoard(
    page,
    boardWorld({
      agentDefs: {
        agents: [...[agent.available(AG.avail), agent.available(AG.avail2), agent.available("zz-nameless")]],
        unreadable: [{ role: "bad-role", version: 4 }],
      },
      teams: [team({ members: [AG.avail, AG.avail2, "ghost-member"], lead: AG.avail })],
    }),
  );
  // a row the host could not decode: its Role and version, "không đọc được", and no action
  const bad = page.getByTestId("board-unreadable");
  await expect(bad).toContainText("bad-role");
  await expect(bad).toContainText(STATE_WORD.unreadable);
  await expect(bad).toContainText("4");
  await expect(bad.getByRole("button")).toHaveCount(0);
  // a definition whose Role the host does not name is shown by its id
  await expect(rowOf(page, "zz-nameless")).toBeVisible();
  // a member the agent list does not hold: its id and "không đọc được"
  const ghost = rowOf(teamList(page, "Đội Alpha"), "ghost-member");
  await expect(ghost).toContainText(STATE_WORD.unreadable);
});

test("a lead is marked with its state and no line of the board gives a lead a power", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "doing", toTeam())] } }));
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toContainText("Trưởng nhóm");
  await expect(region(page, "Kỹ thuật")).toContainText(`Người đứng đầu`);
  // the lines that name a lead say a name and a state and nothing else it may do
  const lines = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .filter((e) => e.children.length === 0)
      .map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter((t) => /Trưởng nhóm|Người đứng đầu/.test(t) && t.length < 160),
  );
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) expect(l, l).not.toMatch(/duyệt|bắt đầu|chạy|giao việc|phân công|đề xuất|quyết định|phê|quản lý/i);
});

// =====================================================================================================================================================
// Figures and activity (AC270 to AC273)

const FIG = { runs: 37, succeeded: 29, failed: 6, costUsd: 1.23, costed: 3 };
const figures = {
  evals: { oldest: "2026-12-01T00:00:00Z", role: [grp(AG.avail, FIG), grp(AG.paused, { runs: 4, succeeded: 4, costed: 0, costUsd: 0 })] },
  evalsByDays: {
    7: { role: [grp(AG.avail, { runs: 17, succeeded: 11, failed: 5, costUsd: 0.45, costed: 2 })] },
    90: { role: [grp(AG.avail, { runs: 97, succeeded: 83, failed: 13, costUsd: 9.87, costed: 9 })] },
  },
};

test("the board's figures equal Đánh giá's for each window", async ({ page }) => {
  await openBoard(page, boardWorld(figures as World));
  const row = rowOf(teamList(page, "Đội Alpha"), name(AG.avail));
  // the word of the succeeded count is "Thành công" (not "Xong tốt"), with the host's number next to it
  await expect(row).toContainText(`Thành công ${FIG.succeeded}`);
  await expect(row).not.toContainText("Xong tốt");
  const WINDOWS = [
    [30, FIG.runs, FIG.succeeded, FIG.failed, "$1.23"],
    [7, 17, 11, 5, "$0.45"],
    [90, 97, 83, 13, "$9.87"],
  ] as const;
  // the values are the host's, exactly as sent: runs, ended well, failed and the cost; no average or rate on the board
  for (const [days, runs, ok, bad, cost] of WINDOWS) {
    if (days !== 30) await windowBtn(page, days).click();
    await expect(row).toContainText(num(runs));
    await expect(row).toContainText(num(ok));
    await expect(row).toContainText(num(bad));
    await expect(row).toContainText(cost);
    await expect(page.getByText(new RegExp(`${days} ngày gần nhất`)).first()).toBeVisible();
    const asked = (await since(page, 0, "eval_stats")).filter((c) => c.args.days === days);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0].args).toEqual({ days, by: "role" });
  }
  // a cost with no costed run is a dash, as Đánh giá shows it
  await windowBtn(page, 30).click();
  const paused = rowOf(teamList(page, "Đội Alpha"), name(AG.paused));
  await expect(paused).toContainText(num(4));
  await expect(paused).not.toContainText("$0");
  // the one honest line about what the figures are
  await expect(page.getByText(W.figuresNote)).toBeVisible();
  await expect(page.getByText(/kết quả gần nhất/)).toHaveCount(1);
  // Agents › Đánh giá › Vai says the same runs and cost for the same window
  await layouts(page).getByRole("button", { name: "Đánh giá", exact: true }).click();
  await page.getByRole("group", { name: "Nhóm theo" }).getByRole("button", { name: "Vai", exact: true }).click();
  for (const [days, runs, , , cost] of WINDOWS) {
    await page
      .getByRole("group", { name: "Khoảng thời gian" })
      .getByRole("button", { name: `${days} ngày`, exact: true })
      .click();
    await expect(page.getByTestId(`eval-${AG.avail}`)).toContainText(String(runs));
    await expect(page.getByTestId(`eval-${AG.avail}`)).toContainText(cost);
  }
  await onlyBoard(page, ["eval_stats"]);
});

test("an agent with no figures, and a host without eval.stats, say chưa có số liệu and no error", async ({ page }) => {
  await openBoard(page, boardWorld({ evals: { role: [grp(AG.avail, FIG)] } }));
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toContainText(num(FIG.runs));
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail2))).toContainText(W.noFigures);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a host that does not hold eval.stats answers null and every agent says chưa có số liệu", async ({ page }) => {
  await openBoard(page, boardWorld({ evals: null as never }));
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toContainText(W.noFigures);
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.paused))).toContainText(W.noFigures);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a figures read that fails with a plain string is shown once with a retry and leaves the board", async ({ page }) => {
  await openBoard(page, boardWorld({ evalsError: "the host is busy", evals: { role: [grp(AG.avail, FIG)] } } as World));
  await expect(page.getByText(/the host is busy/)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Thử lại", exact: true })).toBeVisible();
  // the rest of the board stays
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toBeVisible();
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeEnabled();
  await setFake(page, { evalsError: null });
  await page.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toContainText(num(FIG.runs));
  await expect(page.getByText(/the host is busy/)).toHaveCount(0);
});

test("a board that cannot say what an agent runs says so", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "doing", toAgent(AG.avail), { newest: running })] } }));
  const rows = [name(AG.avail), name(AG.avail2), name(AG.paused)];
  for (const n of rows) await expect(rowOf(teamList(page, "Đội Alpha"), n)).toContainText(W.activity);
  // the only "đang chạy" is the Việc's own newest-run word on its held line, never a word of the agent
  const said = await page.evaluate(() =>
    [...document.querySelectorAll("[data-testid=agent-board] *")]
      .filter((e) => e.children.length === 0 && !e.closest("[data-testid=board-held]") && /rảnh|đang chạy/i.test(e.textContent ?? ""))
      .map((e) => e.textContent),
  );
  expect(said).toEqual([]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the board never works out what an agent runs", async ({ page }) => {
  await openAgents(
    page,
    boardWorld({ viec: { cards: [viec(1, "doing", toAgent(AG.avail), { newest: running }), viec(2, "doing", toTeam(), { newest: running })] } }),
  );
  await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
  const from = await mark(page);
  await boardTab(page).click();
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail))).toContainText(W.activity);
  await refresh(page).click();
  await waitMore(page, from, "eval_stats", 1);
  // no call reads a Task or an Execution; the only one that names an activity is the V3-3 read (`onlyBoard` holds it to no `hostId`)
  const all = await since(page, from, /.*/);
  expect(all.map((c) => c.cmd).filter((c) => /^(task_get|task_list|execution_|host_task_)|activ/i.test(c) && c !== "host_agent_activity")).toEqual([]);
  await onlyBoard(page, [], from);
});

// =====================================================================================================================================================
// The Việc an agent holds, and the card (AC274, AC275)

const HELD = () => [
  viec(1, "doing", toAgent(AG.avail), {
    newest: {
      ...running,
      run: null,
      execution: {
        id: "ex-1",
        attempt: 1,
        observed: "running",
        outcome: null,
        runPhase: null,
        failure: null,
        startedAt: "2026-12-13T09:00:00Z",
        endedAt: null,
      },
    },
  }),
  viec(2, "review", toTeam(), { needsYou: true }),
  viec(3, "backlog", toAgent(AG.avail)),
  viec(4, "done", toAgent(AG.avail)),
  viec(5, "todo", { assignee: "ghost", assigneeTarget: { kind: "agent", id: "ghost-role" } }),
  viec(6, "todo", toUse()),
  viec(7, "doing", { assignee: "ana" }),
  viec(8, "cancelled", toTeam()),
];

test("the board lists the Việc each target holds", async ({ page }) => {
  await openBoard(page, boardWorld({ uses: [ikeUse()], viec: { cards: HELD() } }));
  const alpha = teamList(page, "Đội Alpha");
  const po = rowOf(alpha, name(AG.avail));
  // an agent holds the open Việc that name it: key, title, status word; a Việc in Chờ xếp is counted and not listed; closed ones are not shown
  await expect(po).toContainText("VIEC-1");
  await expect(po).toContainText("Việc 1");
  await expect(po).toContainText("Đang làm");
  await expect(po).toContainText("1 đang chờ xếp");
  await expect(po).not.toContainText("VIEC-3");
  await expect(po).not.toContainText("VIEC-4");
  // the Đội holds what was given to it, and a Việc given to a use sits under the use's Đội; "cần bạn" is the card's own mark
  const eng = region(page, "Kỹ thuật");
  await expect(eng).toContainText("VIEC-2");
  await expect(eng).toContainText("VIEC-6");
  await expect(eng).toContainText("Chờ duyệt");
  await expect(eng).toContainText(/cần bạn/i);
  await expect(eng).not.toContainText("VIEC-8");
  await expect(po).not.toContainText("VIEC-2");
  // a target the host cannot find, and no place for a person's text
  await expect(region(page, "Không rõ người nhận")).toContainText("VIEC-5");
  await expect(page.getByText("VIEC-7")).toHaveCount(0);
  // read one status at a time, the closed ones left out, and the list never claims to be complete
  const statuses = (await since(page, 0, "host_item_board")).map((c) => c.args.args.status);
  for (const st of ["todo", "doing", "review", "backlog"]) expect(statuses, st).toContain(st);
  await expect(page.getByText(W.atOpen).first()).toBeVisible();
  await expect(page.getByText(/đã đủ|đầy đủ|toàn bộ/i)).toHaveCount(0);
  await onlyBoard(page, []);
});

test("at most five Việc show under a row, then how many more, and a status read that stopped early says so", async ({ page }) => {
  const cards = Array.from({ length: 7 }, (_, i) => viec(i + 10, "doing", toAgent(AG.avail2)));
  await openBoard(page, boardWorld({ viec: { cards } }));
  const ba = rowOf(teamList(page, "Đội Alpha"), name(AG.avail2));
  await expect(ba).toContainText("và 2 Việc nữa");
  await expect(ba.getByText(/VIEC-1\d/)).toHaveCount(5);
});

test("a status the pass could not read to the end says Danh sách chưa đủ and never claims to be complete", async ({ page }) => {
  // each page holds one card, at most five pages a status: a sixth card of the status is not read
  const cards = Array.from({ length: 8 }, (_, i) => viec(i + 10, "doing", toAgent(AG.avail2)));
  await openBoard(page, boardWorld({ viec: { cards, cut: 1 } }));
  await expect(page.getByText(/Danh sách chưa đủ: mới đọc \d+ Việc\./)).toBeVisible();
  await expect(page.getByText(/đã đủ|đầy đủ/i)).toHaveCount(0);
  const doing = (await since(page, 0, "host_item_board")).filter((c) => c.args.args.status === "doing");
  expect(doing.length).toBeLessThanOrEqual(10); // 5 pages, a dev build may read twice
});

const MARKS = [
  ["an agent that is paused", toAgent(AG.paused), "Đang tạm dừng"],
  ["an agent that is terminated", toAgent(AG.terminated), "Đã chấm dứt"],
  ["an agent the host no longer holds", { assignee: "Cũ", assigneeTarget: { kind: "agent", id: "ghost-role" } }, "không còn trên host"],
  ["a use whose workflow is gone", { assignee: "Cách dùng cũ", assigneeTarget: { kind: "use", id: ID.use3 } }, "quy trình đã mất"],
  ["a typed value the host cannot read", { assignee: "Tên đã lưu", assigneeTarget: { kind: "agent", id: AG.mystery } }, "không đọc được"],
  ["a pair the host answers unreadable alone", { assignee: null, assigneeTarget: { unreadable: true } }, "Người nhận · không đọc được"],
] as const;

test("a card says its agent is paused, gone or unreadable in text, and says nothing for a target that is fine", async ({ page }) => {
  const cards = [
    ...MARKS.map(([, t], i) => viec(`m${i}`, "todo", t)),
    viec("ok1", "todo", toAgent(AG.avail)),
    viec("ok2", "todo", toTeam()),
    viec("ok3", "todo", toUse()),
    viec("ok4", "todo", { assignee: "ana" }),
    viec("ok5", "todo", {}),
  ];
  await openViecLayout(
    page,
    boardWorld({ uses: [ikeUse(), ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined, folders: [PATH.web] })], viec: { cards } }),
  );
  const from = await mark(page);
  for (const [i, [label, t, word]] of MARKS.entries()) {
    const c = cardEl(page, `wi-m${i}`);
    await expect(c, label).toBeVisible({ timeout: 15_000 });
    await expect(c, label).toContainText(word);
    if (t.assignee) await expect(c, label).toContainText(t.assignee);
  }
  // an available agent, an Đội, a use that exists, a person's text and no assignee: the card is as it was
  for (const id of ["ok1", "ok2", "ok3", "ok4", "ok5"]) {
    const text = await flat(cardEl(page, `wi-${id}`));
    expect(text, id).not.toMatch(/Đang tạm dừng|Đã chấm dứt|không còn trên host|quy trình đã mất|không đọc được|chưa Sẵn sàng/);
    expect(text, id).not.toContain(" · Sẵn sàng");
  }
  // the mark adds no read: the card's own answer carries it
  expect((await since(page, from, /^(host_item_get|host_item_detail|host_item_list)$/)).length).toBe(0);
  await onlyBoard(page, [], from);
});

// =====================================================================================================================================================
// Giving a Việc from the board (AC276 to AC279)

const GIVE_CARDS = () => [
  viec(1, "todo"),
  viec(2, "doing"),
  viec(3, "done"),
  viec(4, "cancelled"),
  viec(5, "backlog"),
  viec(6, "review", toAgent(AG.avail2)),
  viec(7, "todo", { title: "Sửa trang đăng nhập" }),
];

test("giving a Việc from the board only writes the assignee", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  const from = await mark(page);
  await giveBtn(page, name(AG.avail2)).first().click();
  await readChooser(page);
  // the Việc that can take an assignee (Chờ xếp, Chưa giao, Đang làm, Chờ duyệt), the ones already given here marked, the read said to be the owner's click
  for (const key of ["VIEC-1", "VIEC-2", "VIEC-5", "VIEC-6", "VIEC-7"]) await expect(viecOption(page, key), key).toBeVisible();
  for (const key of ["VIEC-3", "VIEC-4"]) await expect(viecOption(page, key), key).toHaveCount(0);
  await expect(viecOption(page, "VIEC-6")).toContainText("đã giao cho mục này");
  await expect(giveDlg(page)).toContainText(W.atClick);
  // searchable by key and title
  const search = giveDlg(page).getByRole("textbox");
  await expect(giveDlg(page)).toContainText(W.hint);
  await search.fill("đăng nhập");
  await expect(viecOption(page, "VIEC-7")).toBeVisible();
  await expect(viecOption(page, "VIEC-1")).toHaveCount(0);
  await search.fill("");
  await viecOption(page, "VIEC-1").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  // exactly one `item.edit` whose arguments are the id and the target and nothing else (no assignee text, no clear, no title), after the Việc was read again
  await waitCount(page, from, "host_item_edit", 1);
  const edit = (await since(page, from, "host_item_edit"))[0];
  expect(edit.args).toEqual({ args: { id: "wi-1", assigneeTarget: { kind: "agent", id: AG.avail2 } } });
  const names = (await since(page, from, /^host_item_(get|edit)$/)).map((c) => c.cmd);
  expect(names.indexOf("host_item_get")).toBeGreaterThanOrEqual(0);
  expect(names.indexOf("host_item_get")).toBeLessThan(names.indexOf("host_item_edit"));
  await expect(giveDlg(page)).toContainText(`Đã giao cho ${name(AG.avail2)}. Chưa chạy gì.`);
  // the board reads again and the agent holds the Việc (the dialog is closed first: it hides the board from the page's roles while open)
  await giveDlg(page).getByRole("button", { name: "Đóng", exact: true }).click();
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.avail2))).toContainText("VIEC-1");
  await onlyBoard(page, ["host_item_edit"], from);
});

test("giving a Việc to an Đội writes the Đội and nothing starts", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  const from = await mark(page);
  // an Đội can always be chosen, with its lead's name and state in a line
  await expect(page.getByText(`Trưởng nhóm: ${name(AG.avail)} (${STATE_WORD.available})`).first()).toBeVisible();
  await giveFromBoard(page, "Đội Alpha", "2");
  await waitCount(page, from, "host_item_edit", 1);
  expect((await since(page, from, "host_item_edit"))[0].args).toEqual({ args: { id: "wi-2", assigneeTarget: { kind: "team", id: ID.team } } });
  await expect(giveDlg(page)).toContainText("Đã giao cho Đội Alpha. Chưa chạy gì.");
  await onlyBoard(page, ["host_item_edit"], from);
});

test("an agent that is not available cannot be given a Việc, with the reason in text", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  const from = await mark(page);
  for (const id of [AG.paused, AG.terminated, AG.draft]) await expect(giveBtn(page, name(id)).first()).toBeDisabled();
  await expect(rowOf(teamList(page, "Đội Alpha"), name(AG.paused))).toContainText(STATE_WORD.paused);
  expect(await countSince(page, from, "host_item_edit")).toBe(0);
});

test("giving a Việc that has an assignee asks first, Hủy is first and Enter never confirms", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "todo", { assignee: "ana" }), viec(2, "todo")], getPatch: { "wi-2": { assignee: "Minh" } } } }));
  const from = await mark(page);
  await giveBtn(page, name(AG.avail2)).first().click();
  await readChooser(page);
  await viecOption(page, "VIEC-1").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  // before the write: who it replaces; Hủy first; Enter does not confirm
  const ask = page.locator("[data-confirm]");
  await expect(ask).toContainText("Việc này đang giao cho ana; giao lại sẽ thay người đó.");
  await expect(ask.getByRole("button").first()).toHaveText("Hủy");
  await expect(ask.getByRole("button", { name: "Hủy", exact: true })).toBeFocused();
  // Enter lands on Hủy: it cancels, it never confirms
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  expect(await countSince(page, from, "host_item_edit")).toBe(0);
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  await answer(page, true);
  await waitCount(page, from, "host_item_edit", 1);
  expect((await since(page, from, "host_item_edit"))[0].args.args).toEqual({ id: "wi-1", assigneeTarget: { kind: "agent", id: AG.avail2 } });
  // the question is built from a read made just before the write: the list showed no assignee for VIEC-2, the host now says Minh
  await viecOption(page, "VIEC-2").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  await expect(page.locator("[data-confirm]")).toContainText("Minh");
  await answer(page, false);
  await onlyBoard(page, ["host_item_edit"], from);
});

test("giving a Việc already given to the same target asks nothing and sends nothing", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "todo", toAgent(AG.avail2))] } }));
  const from = await mark(page);
  await giveBtn(page, name(AG.avail2)).first().click();
  await readChooser(page);
  await viecOption(page, "VIEC-1").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  await expect(giveDlg(page)).toContainText(`Việc này đã giao cho ${name(AG.avail2)}.`);
  await expect(page.locator("[data-confirm]")).toHaveCount(0);
  expect(await countSince(page, from, "host_item_edit")).toBe(0);
  expect(await countSince(page, from, "host_item_get")).toBeGreaterThan(0);
});

for (const [code, message] of [
  ["invalid_args", "agent chưa Sẵn sàng; hãy chọn agent khác"],
  ["not_found", "không có người nhận này"],
] as const) {
  test(`a refused give shows the host's words and reads again: ${code}`, async ({ page }) => {
    await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS(), fail: { host_item_edit: { code, message } } } }));
    const from = await mark(page);
    await giveFromBoard(page, name(AG.avail2), "1");
    await waitCount(page, from, "host_item_edit", 1);
    // once, as the host says it; the lists are read again; the dialog keeps what the owner chose; nothing is sent again
    await expect(giveDlg(page).getByText(message)).toHaveCount(1);
    await waitMore(page, from, "host_agent_def_list", 0);
    await expect(viecOption(page, "VIEC-1")).toBeVisible();
    await expect(giveDlg(page).getByRole("button", { name: "Giao", exact: true })).toBeEnabled();
    expect(await countSince(page, from, "host_item_edit")).toBe(1);
    await onlyBoard(page, ["host_item_edit"], from);
  });
}

test("a host without typed assignees refuses the give with its words and the button stays off", async ({ page }) => {
  await openBoard(page, boardWorld({ itemAssignee: true, viec: { cards: GIVE_CARDS(), typedOff: true } }));
  await giveFromBoard(page, name(AG.avail2), "1");
  await expect(giveDlg(page).getByText(/host này chưa có người nhận có kiểu/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeDisabled();
  expect((await since(page, 0, "host_item_edit")).length).toBe(1);
});

test("a host that says it has no typed assignee shows the warning and no give button, before any write", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS(), typedOff: true } }));
  await expect(page.getByText(/Host đang chạy là bản cũ, chưa nhận người nhận kiểu/)).toBeVisible();
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeDisabled();
  expect((await since(page, 0, "host_item_edit")).length).toBe(0);
});

test("giving to run is a second click, and Chờ xếp offers none", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  const from = await mark(page);
  await giveFromBoard(page, name(AG.avail2), "1");
  await expect(giveDlg(page).getByRole("button", { name: "Giao để chạy…", exact: true })).toBeVisible();
  // nothing started: the label is written and that is all
  expect(await countSince(page, from, START)).toBe(0);
  await giveDlg(page).getByRole("button", { name: "Giao để chạy…", exact: true }).click();
  await expect(v15(page)).toBeVisible();
  expect(await countSince(page, from, START)).toBe(0);
  // the owner's own Giao in the V1-5 dialog is what starts the Lượt giao
  await expect(page.getByTestId("viec-give-confirm")).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId("viec-give-confirm").click();
  await waitCount(page, from, "execution_run", 1);
  await onlyBoard(page, ["host_item_edit", /^(worktree_add|task_create|host_item_link|execution_run|host_item_move)$/], from);
});

test("a Việc in Chờ xếp is given a label and nothing else: the board says it stays parked", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  const from = await mark(page);
  await giveFromBoard(page, name(AG.avail2), "5");
  await expect(giveDlg(page)).toContainText("Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra.");
  await expect(giveDlg(page).getByRole("button", { name: "Giao để chạy…", exact: true })).toHaveCount(0);
  expect(await countSince(page, from, START)).toBe(0);
  await onlyBoard(page, ["host_item_edit"], from);
});

test('"Đọc danh sách" is always there: pressing it again reads again and refreshes the marks', async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  await giveBtn(page, name(AG.avail2)).first().click();
  const read = giveDlg(page).getByRole("button", { name: "Đọc danh sách", exact: true });
  const from = await mark(page);
  await read.click();
  await expect(chooser(page)).toBeVisible();
  await expect(read).toBeVisible();
  await expect(viecOption(page, "VIEC-1")).not.toContainText("đã giao cho mục này");
  await expect(viecOption(page, "VIEC-6")).toContainText("đã giao cho mục này");
  await viecOption(page, "VIEC-1").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  await waitCount(page, from, "host_item_edit", 1);
  // the list on screen is the one read before the write; the next press reads the host again
  const reads = await countSince(page, from, "host_item_list");
  await read.click();
  await waitMore(page, from, "host_item_list", reads);
  await expect(viecOption(page, "VIEC-1")).toContainText("đã giao cho mục này");
  await onlyBoard(page, ["host_item_edit"], from);
});

test('picking another row hides "Giao để chạy…" and the result of the last give', async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
  await giveFromBoard(page, name(AG.avail2), "1");
  const run = giveDlg(page).getByRole("button", { name: "Giao để chạy…", exact: true });
  await expect(run).toBeVisible();
  await expect(giveDlg(page)).toContainText(`Đã giao cho ${name(AG.avail2)}. Chưa chạy gì.`);
  await viecOption(page, "VIEC-2").click();
  await expect(run).toHaveCount(0);
  await expect(giveDlg(page)).not.toContainText("Đã giao cho");
  // the new pick is given on its own
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  await expect(giveDlg(page)).toContainText(`Đã giao cho ${name(AG.avail2)}. Chưa chạy gì.`);
  await expect(run).toBeVisible();
});

test("a row click is ignored while a give is going", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS(), getDelayMs: 2000 } }));
  const from = await mark(page);
  await giveBtn(page, name(AG.avail2)).first().click();
  await readChooser(page);
  await viecOption(page, "VIEC-1").click();
  await giveDlg(page).getByRole("button", { name: "Giao", exact: true }).click();
  // the write waits for the delayed read of the Việc: another row does nothing meanwhile
  await expect(viecOption(page, "VIEC-2")).toHaveAttribute("aria-disabled", "true");
  await viecOption(page, "VIEC-2").click({ force: true });
  await expect(viecOption(page, "VIEC-1")).toHaveAttribute("aria-selected", "true");
  await expect(viecOption(page, "VIEC-2")).toHaveAttribute("aria-selected", "false");
  await waitCount(page, from, "host_item_edit", 1);
  expect((await since(page, from, "host_item_edit"))[0].args.args).toEqual({ id: "wi-1", assigneeTarget: { kind: "agent", id: AG.avail2 } });
  // the give answered: the rows answer clicks again
  await expect(giveDlg(page)).toContainText(`Đã giao cho ${name(AG.avail2)}. Chưa chạy gì.`);
  await expect(viecOption(page, "VIEC-2")).not.toHaveAttribute("aria-disabled", "true");
  await viecOption(page, "VIEC-2").click();
  await expect(viecOption(page, "VIEC-2")).toHaveAttribute("aria-selected", "true");
  expect(await countSince(page, from, "host_item_edit")).toBe(1);
});

for (const [label, status, said] of [
  ["closed", "done", "Việc này đã đóng: không giao được."],
  ["parked", "backlog", "Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra."],
] as const) {
  test(`"Giao để chạy…" says why it cannot go when the host now holds the Việc as ${label}`, async ({ page }) => {
    await openBoard(page, boardWorld({ viec: { cards: GIVE_CARDS() } }));
    const from = await mark(page);
    await giveFromBoard(page, name(AG.avail2), "1");
    const run = giveDlg(page).getByRole("button", { name: "Giao để chạy…", exact: true });
    await expect(run).toBeVisible();
    // the host moved the Việc between the give and the second click: the second click reads it again and `canGive` decides
    await page.evaluate((st) => {
      const c = (window as any).__fake.state.viec.cards.find((x: any) => x.item.id === "wi-1");
      c.item.status = st;
    }, status);
    await run.click();
    await expect(giveDlg(page)).toContainText(said);
    await expect(v15(page)).toHaveCount(0);
    expect(await countSince(page, from, START)).toBe(0);
  });
}

// =====================================================================================================================================================
// The V1-5 dialog and the Roles (AC280, AC281)

const WF_ROLES = {
  "feature-delivery": {
    id: "feature-delivery",
    name: "Giao tính năng",
    description: "",
    stages: [
      {
        id: "build",
        steps: [
          { id: "a", role: AG.avail },
          { id: "b", role: AG.paused },
          { id: "c", role: AG.norecord },
        ],
        fixLoop: { fixer: AG.terminated },
      },
    ],
  },
  "bug-fix": { id: "bug-fix", name: "Sửa lỗi", description: "", stages: [{ id: "fix", steps: [{ id: "a", role: AG.avail2 }] }] },
};
const giveWorld = (cards: ReturnType<typeof viec>[], over: World = {}) => boardWorld({ wfFull: WF_ROLES, viec: { cards }, ...over });
async function openGiveFromMenu(page: Page, key: string) {
  await trigger(page, key).click();
  await page.getByTestId("viec-give").click();
  await expect(v15(page)).toBeVisible();
  await expect(page.getByTestId("viec-give-confirm")).toBeEnabled({ timeout: 10_000 });
}

test("the give dialog shows the Roles of each workflow and their states", async ({ page }) => {
  await openViecLayout(page, giveWorld([viec(1, "todo", toAgent(AG.avail))]));
  const from = await mark(page);
  await openGiveFromMenu(page, "VIEC-1");
  const d = v15(page);
  // the target, its kind and its state now; the Roles of each workflow with their words; the workflow that uses the assignee's Role marked
  await expect(d).toContainText(name(AG.avail));
  await expect(d).toContainText(STATE_WORD.available);
  const feature = d.getByText("Giao tính năng").first().locator("xpath=ancestor::*[self::li or self::div][1]");
  await expect(d).toContainText(name(AG.paused));
  await expect(d).toContainText("chưa Sẵn sàng");
  await expect(d).toContainText("chưa có định nghĩa");
  await expect(d).toContainText("dùng Role của người nhận");
  void feature;
  // each workflow is read once with its id, and no read carries a hostId
  const got = await since(page, from, "workflow_get");
  expect(new Set(got.map((c) => c.args.id))).toEqual(new Set(["feature-delivery", "bug-fix"]));
  // on the route "Không dùng quy trình" the sentence is there, and "Giao" stays on while a Role is not available (the host decides)
  await expect(d.getByTestId("viec-give-route-none")).toHaveAttribute("aria-checked", "true");
  await expect(d).toContainText(W.noRole);
  await expect(page.getByTestId("viec-give-confirm")).toBeEnabled();
  await onlyBoard(page, [], from);
});

test("the Role lines show the Role alone until the agent list is ready, never a false missing definition", async ({ page }) => {
  await openViecLayout(page, giveWorld([viec(1, "todo", toAgent(AG.avail))]));
  // the Role lines must show inside the delay; wide enough that a busy machine does not use it up
  await setFake(page, { agentDefsDelayMs: 8000 });
  await trigger(page, "VIEC-1").click();
  await page.getByTestId("viec-give").click();
  const d = v15(page);
  await expect(d.getByTestId("viec-give-roles")).toContainText("Giao tính năng");
  await expect(d.getByTestId("viec-give-roles")).toContainText(/ux/i, { timeout: 5_000 });
  // while the list is out: no state word of a Role is claimed, and no Role is called undefined
  await expect(d.getByTestId("viec-give-roles")).not.toContainText("chưa có định nghĩa");
  await expect(d.getByTestId("viec-give-roles")).not.toContainText("chưa Sẵn sàng");
  // once it answered: the words are the host's
  await expect(d.getByTestId("viec-give-roles")).toContainText("chưa Sẵn sàng", { timeout: 15_000 });
  await expect(d.getByTestId("viec-give-roles")).toContainText("chưa có định nghĩa");
});

test("the give dialog names an Đội's lead and members with their states, and the mandatory sentence stays", async ({ page }) => {
  await openViecLayout(page, giveWorld([viec(1, "todo", toTeam())]));
  await openGiveFromMenu(page, "VIEC-1");
  const d = v15(page);
  await expect(d).toContainText("Đội Alpha");
  for (const id of [AG.avail, AG.avail2, AG.paused]) await expect(d).toContainText(name(id));
  await expect(d).toContainText(STATE_WORD.paused);
  // a workflow that uses any member's Role is marked
  await expect(d).toContainText("dùng Role của người nhận");
  await expect(d).toContainText(W.noRole);
});

for (const [label, over, shown] of [
  ["an agent", toAgent(AG.avail), true],
  ["an Đội", toTeam(), true],
  ["a use", toUse(), true],
  ["a pair the host answers unreadable alone", { assignee: "Tên đã lưu", assigneeTarget: { unreadable: true } }, true],
  ["a person's text", { assignee: "ana" }, false],
  ["no assignee", {}, false],
] as const) {
  test(`the sentence of the route with no workflow is mandatory for a typed assignee: ${label}`, async ({ page }) => {
    await openViecLayout(page, giveWorld([viec(1, "todo", over)], { uses: [ikeUse()] }));
    const from = await mark(page);
    await openGiveFromMenu(page, "VIEC-1");
    const d = v15(page);
    if (shown) {
      await expect(d).toContainText(W.noRole);
    } else {
      // a Việc with no typed assignee opens exactly as today: no sentence, no Role read
      await expect(d).not.toContainText(W.noRole);
      expect(await countSince(page, from, "workflow_get")).toBe(0);
    }
    await onlyBoard(page, [], from);
  });
}

test("the dialog reads at most 20 workflows, one failure is its own line, and Giao stays on", async ({ page }) => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    id: `wf-${String(i).padStart(2, "0")}`,
    name: `Quy trình ${i}`,
    description: "",
    stages: 1,
    steps: 1,
    builtin: false,
  }));
  await openViecLayout(page, giveWorld([viec(1, "todo", toAgent(AG.avail))], { wfWorkflows: many, wfFull: {}, wfGetError: { "wf-03": "disk full" } }));
  const from = await mark(page);
  await openGiveFromMenu(page, "VIEC-1");
  await expect(v15(page)).toContainText("không đọc được quy trình này");
  await expect.poll(() => countSince(page, from, "workflow_get"), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(new Set((await since(page, from, "workflow_get")).map((c) => c.args.id)).size).toBeLessThanOrEqual(20);
  await expect(page.getByTestId("viec-give-confirm")).toBeEnabled();
  await onlyBoard(page, [], from);
});

const FORBIDDEN_KEYS = ["agent", "role", "assignee", "assigneeTarget", "workflowUse", "hostId", "env", "account"];
test("the give dialog sends what it sent before: route A has the keys of V1-5 and no Role", async ({ page }) => {
  await openViecLayout(page, giveWorld([viec(21, "todo", toAgent(AG.avail))]));
  const from = await mark(page);
  await openGiveFromMenu(page, "VIEC-21");
  await page.getByTestId("viec-give-confirm").click();
  await expect
    .poll(async () => (await since(page, from, /^(worktree_add|task_create|host_item_link|execution_run)$/)).map((c) => c.cmd))
    .toEqual(["worktree_add", "task_create", "host_item_link", "execution_run"]);
  const made = (await since(page, from, "task_create"))[0];
  const link = (await since(page, from, "host_item_link"))[0];
  const run = (await since(page, from, "execution_run"))[0];
  expect(made.args).toMatchObject({ title: "VIEC-21", repo: PATH.app, cwd: expect.stringMatching(/^\/w\/app\/viec-21-/) });
  expect(link.args).toEqual({ args: { item: "wi-21", task: expect.stringMatching(/^tk-/) } });
  expect(run.args).toMatchObject({ runtime: "claude", mode: "headless" });
  for (const c of [made, link, run]) {
    const keys = Object.keys(c.args).concat(Object.keys(c.args.args ?? {}));
    for (const k of FORBIDDEN_KEYS) expect(keys, `${c.cmd} ${k}`).not.toContain(k);
  }
  await onlyBoard(page, [/^(worktree_add|task_create|host_item_link|execution_run|host_item_move)$/], from);
});

test("the give dialog sends what it sent before: route B has the keys of V1-5 and no Role", async ({ page }) => {
  await openViecLayout(page, giveWorld([viec(21, "todo", toAgent(AG.avail))]));
  const from = await mark(page);
  await openGiveFromMenu(page, "VIEC-21");
  await v15(page).getByTestId(`viec-give-route-${WORKFLOWS[0].id}`).click();
  await page.getByTestId("viec-give-confirm").click();
  await waitCount(page, from, "wfrun_start", 1);
  const c = (await since(page, from, "wfrun_start"))[0];
  expect(Object.keys(c.args)).toEqual(["start"]);
  const ALLOWED = ["workflow", "task", "ticket", "item", "cwd", "permissions", "limits", "model", "effort"];
  expect(Object.keys(c.args.start).filter((k) => !ALLOWED.includes(k))).toEqual([]);
  expect(c.args.start).toMatchObject({ workflow: WORKFLOWS[0].id, ticket: "VIEC-21", item: "wi-21" });
  for (const k of FORBIDDEN_KEYS) expect(k in c.args.start, k).toBe(false);
  await onlyBoard(page, [/^(worktree_add|wfrun_start|host_item_move)$/], from);
});

// =====================================================================================================================================================
// Leaving Chờ xếp (AC282 to AC284)

const BACKLOG = (over: Record<string, unknown>) => [viec(1, "backlog", over), viec(2, "todo")];
async function openLeave(page: Page, over: Record<string, unknown>, world: World = {}) {
  await openViecLayout(
    page,
    boardWorld({
      uses: [ikeUse(), ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined, folders: [PATH.web] })],
      ...world,
      viec: { cards: BACKLOG(over), ...(world.viec as object) },
    }),
  );
  await toggle(VIEW(page), "Cột Chờ xếp").click();
  await expect(cardEl(page, "wi-1")).toBeVisible({ timeout: 15_000 });
}
const moveToTodo = async (page: Page) => {
  await trigger(page, "VIEC-1").click();
  await page.getByRole("menuitem", { name: "Chuyển sang Chưa giao" }).click();
};
const moves = (page: Page, from: number) => since(page, from, "host_item_move");

for (const [label, over, asks] of [
  ["an agent", toAgent(AG.avail), true],
  ["an Đội", toTeam(), true],
  ["a use", toUse(), true],
  ["a pair read unreadable alone", { assignee: null, assigneeTarget: { unreadable: true } }, true],
  ["a person's text", { assignee: "ana" }, false],
  ["no assignee", {}, false],
] as const) {
  test(`leaving Chờ xếp ${asks ? "asks once" : "asks nothing"} for ${label}`, async ({ page }) => {
    await openLeave(page, over);
    const from = await mark(page);
    await moveToTodo(page);
    if (asks) {
      await expect(question(page, "VIEC-1")).toBeVisible();
      expect(await moves(page, from)).toHaveLength(0);
      // once per move: "Chuyển" sends the one move and no second question follows
      await question(page, "VIEC-1").getByRole("button", { name: "Chuyển", exact: true }).click();
      await expect.poll(async () => (await moves(page, from)).length).toBe(1);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } else {
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect.poll(async () => (await moves(page, from)).length).toBe(1);
    }
  });
}

test("leaving Chờ xếp does not ask for a move that is not the one out of Chờ xếp, nor for Hủy", async ({ page }) => {
  await openViecLayout(page, boardWorld({ viec: { cards: [viec(1, "doing", toAgent(AG.avail)), viec(2, "backlog", toAgent(AG.avail))] } }));
  await toggle(VIEW(page), "Cột Chờ xếp").click();
  const from = await mark(page);
  // Đang làm to Chưa giao: a typed Việc, not from Chờ xếp
  await trigger(page, "VIEC-1").click();
  await page.getByRole("menuitem", { name: "Chuyển sang Chưa giao" }).click();
  await expect.poll(async () => (await moves(page, from)).length).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Chờ xếp to Hủy
  await trigger(page, "VIEC-2").click();
  await page.getByRole("menuitem", { name: "Hủy", exact: true }).click();
  await expect.poll(async () => (await moves(page, from)).length).toBe(2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the question names the target and what the move does, has Hủy first and focused, and Enter never confirms", async ({ page }) => {
  await openLeave(page, toAgent(AG.avail));
  const from = await mark(page);
  await moveToTodo(page);
  const q = question(page, "VIEC-1");
  await expect(q).toBeVisible();
  await expect(q).toContainText(name(AG.avail));
  await expect(q).toContainText(STATE_WORD.available);
  await expect(q).toContainText("Agent");
  await expect(q).toContainText(W.notGiven);
  // three buttons in this order, and the focus on Hủy
  const names = (await q.getByRole("button").allInnerTexts()).map((s) => s.trim()).filter((s) => ["Hủy", "Chuyển", "Chuyển và giao…"].includes(s));
  expect(names).toEqual(["Hủy", "Chuyển", "Chuyển và giao…"]);
  await expect(q.getByRole("button", { name: "Hủy", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question(page, "VIEC-1")).toHaveCount(0);
  expect(await moves(page, from)).toHaveLength(0);
  // Esc is a Hủy as well
  await moveToTodo(page);
  await page.keyboard.press("Escape");
  await expect(question(page, "VIEC-1")).toHaveCount(0);
  expect(await moves(page, from)).toHaveLength(0);
  await expect(column(page, "Chờ xếp")).toContainText("VIEC-1");
});

test("the question's buttons move, or move and open the give dialog", async ({ page }) => {
  await openLeave(page, toTeam());
  const from = await mark(page);
  // "Chuyển": the one move, to Chưa giao, with the status and revision shown, and no give dialog
  await moveToTodo(page);
  await question(page, "VIEC-1").getByRole("button", { name: "Chuyển", exact: true }).click();
  await expect.poll(async () => (await moves(page, from)).length).toBe(1);
  expect((await moves(page, from))[0].args).toEqual({ args: { id: "wi-1", to: "todo", shownStatus: "backlog", shownRev: 7 } });
  await expect(v15(page)).toHaveCount(0);
  await expect(column(page, "Chưa giao")).toContainText("VIEC-1");
  // no start from a move
  expect(await countSince(page, from, START)).toBe(0);
  await onlyBoard(page, ["host_item_move"], from);
});

test("Chuyển và giao… moves, then opens the V1-5 dialog whose Giao is the owner's own click", async ({ page }) => {
  await openLeave(page, toAgent(AG.avail));
  const from = await mark(page);
  await moveToTodo(page);
  await question(page, "VIEC-1").getByRole("button", { name: "Chuyển và giao…", exact: true }).click();
  await expect(v15(page)).toBeVisible({ timeout: 10_000 });
  expect(await moves(page, from)).toHaveLength(1);
  // nothing starts until the owner presses Giao
  expect(await countSince(page, from, START)).toBe(0);
  await onlyBoard(page, ["host_item_move"], from);
});

for (const button of ["Chuyển", "Chuyển và giao…"] as const) {
  test(`a refused move leaves the Việc in Chờ xếp with the host's words, and opens no give dialog: ${button}`, async ({ page }) => {
    await openLeave(page, toAgent(AG.avail), {
      viec: { cards: BACKLOG(toAgent(AG.avail)), fail: { host_item_move: { code: "invalid_args", message: "Việc đã thay đổi" } } },
    } as World);
    const from = await mark(page);
    await moveToTodo(page);
    await question(page, "VIEC-1").getByRole("button", { name: button, exact: true }).click();
    await expect.poll(async () => (await moves(page, from)).length).toBe(1);
    await expect(page.getByText("Việc đã thay đổi").first()).toBeVisible();
    await expect(column(page, "Chờ xếp")).toContainText("VIEC-1");
    await expect(v15(page)).toHaveCount(0);
    expect(await countSince(page, from, START)).toBe(0);
  });
}

for (const state of ["armed", "waiting", "void", "stopped"]) {
  test(`"Chuyển và giao…" is off with its reason when a rule row of the Chưa giao column exists: ${state}`, async ({ page }) => {
    await openLeave(page, toAgent(AG.avail), { rules: [rule(state)] });
    await moveToTodo(page);
    const q = question(page, "VIEC-1");
    await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeDisabled();
    await expect(q).toContainText("chuyển trước");
    // the D108 sentence always stands; the rule line says if the rule is on or not on at this moment
    await expect(q).toContainText(W.notGiven);
    await expect(q).toContainText(state === "armed" ? W.ruleArmed : W.ruleRow);
    // the plain "Chuyển" stays on
    await expect(q.getByRole("button", { name: "Chuyển", exact: true })).toBeEnabled();
  });
}

for (const [label, rules] of [
  ["no rule", []],
  ["a rule of another repo", [rule("armed", { repo: PATH.web })]],
  ["a rule for another column", [rule("armed", { status: "doing" })]],
] as const) {
  test(`"Chuyển và giao…" is on and no rule line shows when the read finds ${label}`, async ({ page }) => {
    await openLeave(page, toAgent(AG.avail), { rules: [...rules] });
    await moveToTodo(page);
    const q = question(page, "VIEC-1");
    await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeEnabled();
    await expect(q).not.toContainText("Cột Chưa giao có quy tắc");
    await expect(q).toContainText(W.notGiven);
  });
}

test('the rules are read again when the question opens, and "Chuyển và giao…" is off while that read is in flight', async ({ page }) => {
  await openLeave(page, toAgent(AG.avail), { rules: [] });
  const from = await mark(page);
  await setFake(page, { ruleListDelayMs: 2500 });
  await moveToTodo(page);
  const q = question(page, "VIEC-1");
  await waitMore(page, from, "host_column_rule_list", 0);
  const go = q.getByRole("button", { name: "Chuyển và giao…", exact: true });
  await expect(go).toBeDisabled();
  await expect(q).toContainText("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(go).toBeEnabled({ timeout: 15_000 });
  await expect(q).not.toContainText("Chưa đọc được các quy tắc cột");
});

test('"Chuyển và giao…" is off when the rule read failed, and the line of a rule is absent', async ({ page }) => {
  await openLeave(page, toAgent(AG.avail), { ruleListFail: { code: "internal", message: "boom" } } as never);
  await moveToTodo(page);
  const q = question(page, "VIEC-1");
  await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeDisabled();
  await expect(q).toContainText("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(q).not.toContainText("Cột Chưa giao có quy tắc");
  await expect(q).toContainText(W.notGiven);
});

test('"Chuyển và giao…" is off on a host that has the column-rule cap and no rules, with its own sentence', async ({ page }) => {
  await openLeave(page, toAgent(AG.avail), { ruleListNull: true });
  await moveToTodo(page);
  const q = question(page, "VIEC-1");
  await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeDisabled();
  await expect(q).toContainText("Host này chưa có quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(q).not.toContainText("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(q.getByRole("button", { name: "Chuyển", exact: true })).toBeEnabled();
});

test('"Chuyển và giao…" is off on a host that reports no column-rule cap, and says the rules are not read', async ({ page }) => {
  await openLeave(page, toAgent(AG.avail), { columnRules: false });
  await moveToTodo(page);
  const q = question(page, "VIEC-1");
  await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeDisabled();
  await expect(q).toContainText("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(q).not.toContainText("Host này chưa có quy tắc cột: chuyển trước, rồi giao từ thẻ.");
  await expect(q.getByRole("button", { name: "Chuyển", exact: true })).toBeEnabled();
});

for (const [label, over, reason] of [
  ["an agent that is not available", toAgent(AG.paused), "chưa Sẵn sàng"],
  ["an agent the host no longer holds", { assignee: "Cũ", assigneeTarget: { kind: "agent", id: "ghost-role" } }, "không còn trên host"],
  ["a use that lost its workflow", { assignee: "Cũ", assigneeTarget: { kind: "use", id: ID.use3 } }, "không còn trên host"],
  ["a pair read unreadable alone", { assignee: null, assigneeTarget: { unreadable: true } }, "không đọc được"],
] as const) {
  test(`"Chuyển và giao…" is off with its reason for a target that cannot take it: ${label}`, async ({ page }) => {
    await openLeave(page, over);
    await moveToTodo(page);
    const q = question(page, "VIEC-1");
    await expect(q.getByRole("button", { name: "Chuyển và giao…", exact: true })).toBeDisabled();
    await expect(q).toContainText(reason);
    await expect(q.getByRole("button", { name: "Chuyển", exact: true })).toBeEnabled();
  });
}

// =====================================================================================================================================================
// The reworded rule (AC285), the Gate C reading (AC287), text and keyboard (AC288, AC289)

for (const layout of ["list", "board"] as const) {
  test(`the Agents view keeps each repo's own workflow and says so: ${layout}`, async ({ page }) => {
    await openAgents(page, boardWorld({ agents: { 4000: { status: "idle", sessionId: "c", name: null } } }), layout, {}, true);
    await expect(page.getByText(W.ownFlows)).toBeVisible({ timeout: 15_000 });
    // nothing here groups runs by department or Đội
    await expect(page.getByText(/theo phòng ban|nhóm theo Đội/i)).toHaveCount(0);
  });
}

test("assigning, moving and marking start nothing, in Chờ xếp, Đang làm and Xong", async ({ page }) => {
  await openAgents(
    page,
    boardWorld({
      viec: { cards: [viec(1, "backlog", toAgent(AG.avail)), viec(2, "doing", toAgent(AG.paused)), viec(3, "done", toAgent(AG.avail2)), viec(4, "todo")] },
    }),
  );
  await expect(boardTab(page)).toBeVisible({ timeout: 15_000 });
  const from = await mark(page);
  // a mark on each card, a move out of Chờ xếp, a give from the board
  await expect(cardEl(page, "wi-2")).toContainText("Đang tạm dừng", { timeout: 15_000 });
  await toggle(VIEW(page), "Cột Chờ xếp").click();
  await moveToTodo(page);
  await question(page, "VIEC-1").getByRole("button", { name: "Chuyển", exact: true }).click();
  await expect.poll(async () => (await moves(page, from)).length).toBe(1);
  await boardTab(page).click();
  await giveFromBoard(page, name(AG.avail2), "4");
  await waitCount(page, from, "host_item_edit", 1);
  expect(await countSince(page, from, START)).toBe(0);
  await onlyBoard(page, ["host_item_edit", "host_item_move"], from);
});

test("board text renders as text, and the board has no text control but the search", async ({ page }) => {
  const evil = "<img src=x onerror=window.__x=1>";
  const link = "[a](http://x.test) {{x}}";
  await openBoard(
    page,
    boardWorld({
      hostRoles: [hostRole(AG.avail, { name: evil }), ...["ba", "ux", "sa", "tl", "dev", "qa", "tester"].map((id) => hostRole(id))],
      departments: [dept({ name: "<script>window.__x=2</script>" })],
      teams: [team({ name: link })],
      viec: { cards: [viec(1, "doing", toAgent(AG.avail), { title: evil })] },
    }),
  );
  await expect(rowOf(page, evil)).toBeVisible();
  await expect(region(page, "<script>window.__x=2</script>")).toBeVisible();
  await expect(teamList(page, link)).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('a[href="http://x.test"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  // no text control on the board; the give dialog holds one, the search, with its hint
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.getByTestId("agent-board").getByRole("textbox")).toHaveCount(0);
  await giveBtn(page, evil).first().click();
  await readChooser(page);
  await expect(giveDlg(page).getByRole("textbox")).toHaveCount(1);
  await expect(giveDlg(page)).toContainText(W.hint);
  await expect(giveDlg(page).locator('input[type="password"]')).toHaveCount(0);
});

test("the Agent Board and the question are used by keyboard only", async ({ page }) => {
  await openBoard(page, boardWorld({ viec: { cards: [viec(1, "todo"), viec(2, "backlog", toAgent(AG.avail))] } }));
  const from = await mark(page);
  // a name for every control of the board, and every button of it is type=button
  const untyped = await page.evaluate(() =>
    [...document.querySelectorAll("[role=region] button, [role=dialog] button")].filter((b) => !b.getAttribute("type")).map((b) => b.outerHTML.slice(0, 80)),
  );
  expect(untyped).toEqual([]);
  const nameless = await page.evaluate(() =>
    [...document.querySelectorAll("[role=region] button")]
      .filter((b) => !(b.getAttribute("aria-label") || (b as HTMLElement).innerText.trim() || b.getAttribute("title")))
      .map((b) => b.outerHTML.slice(0, 80)),
  );
  expect(nameless).toEqual([]);
  // "Làm mới", an agent's "Giao Việc…", the list, the search, the Việc, "Giao": all by Tab, Enter and Space
  await tabTo(page, /^Làm mới/);
  await tabTo(page, new RegExp(`Giao Việc cho ${name(AG.avail2)}`));
  await page.keyboard.press("Enter");
  await expect(giveDlg(page)).toBeVisible();
  await tabTo(page, /^Đọc danh sách/);
  await page.keyboard.press("Enter");
  await expect(chooser(page)).toBeVisible();
  // Enter in the search sends nothing
  await giveDlg(page).getByRole("textbox").focus();
  await page.keyboard.type("Việc 1");
  await page.keyboard.press("Enter");
  expect(await countSince(page, from, "host_item_edit")).toBe(0);
  await expect(giveDlg(page)).toBeVisible();
  await tabTo(page, /VIEC-1/);
  await page.keyboard.press("Space");
  await tabTo(page, /^Giao$/);
  await page.keyboard.press("Enter");
  await waitCount(page, from, "host_item_edit", 1);
});

test("the question on leaving Chờ xếp is used by keyboard only, with Hủy first", async ({ page }) => {
  await openLeave(page, toAgent(AG.avail));
  const from = await mark(page);
  await trigger(page, "VIEC-1").focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Chuyển sang Chưa giao" }).focus();
  await page.keyboard.press("Enter");
  await expect(question(page, "VIEC-1")).toBeVisible();
  await expect(question(page, "VIEC-1").getByRole("button", { name: "Hủy", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(question(page, "VIEC-1").getByRole("button", { name: "Chuyển", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await moves(page, from)).length).toBe(1);
  const untyped = await page.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].filter((b) => !b.getAttribute("type")).length);
  expect(untyped).toBe(0);
});

// =====================================================================================================================================================
// V3-3 (IKE-376), docs/v3-home-operations-spec.md 4C.4 AC86 to AC93 and AC95: the activity line. Its words case by case are `agentBoard.check.ts`'s; here, that the screen
// asks the host and shows them.

const NOW = new Date("2026-12-23T10:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
/** One Role's entry of `host_agent_activity`, host-shaped; `started` is how long ago each lần chạy going started, oldest first. */
const act = (role: string, now: string, started: number[] = [], last?: Record<string, unknown>) => ({
  role,
  now,
  going: started.map((m) => ({ execution: `ex-${m}`, task: `tk-${m}`, startedAt: ago(m), state: "running" })),
  ...(last ? { last } : {}),
});
const line = (page: Page, id: string) => rowOf(teamList(page, "Đội Alpha"), name(id)).getByTestId("board-activity");
const asked = (page: Page, from = 0) => countSince(page, from, "host_agent_activity");
const FIGURES_TOTALS = "Số liệu cộng dồn của lần chạy headless.";
const visibility = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
async function boardAt(page: Page, over: Record<string, unknown>) {
  await page.clock.install({ time: NOW });
  await openBoard(page, boardWorld(over as World));
}

test("each agent's activity line says what its own Role runs now and how the last lần chạy ended", async ({ page }) => {
  await boardAt(page, {
    agentActivity: {
      agents: [act(AG.avail, "running", [12, 3], { endedAt: ago(180), outcome: "failed" }), act(AG.avail2, "idle", [], { endedAt: ago(0) })],
    },
  });
  await expect(line(page, AG.avail)).toHaveText("Đang chạy · 12 phút · 2 lần chạy · Lần gần nhất: Lỗi, 3 giờ trước");
  await expect(line(page, AG.avail2)).toHaveText("Không chạy gì · Lần gần nhất: vừa rồi");
  // a Role with no entry in the answer is not called free
  await expect(line(page, AG.paused)).toHaveText("Chưa biết hoạt động");
  await expect(page.getByText(FIGURES_TOTALS)).toBeVisible();
  await onlyBoard(page, []);
});

test("the activity line says it is reading, then that it could not read, never the answer before, and the rest of the Board stays", async ({ page }) => {
  await boardAt(page, {
    agentActivity: { agents: [act(AG.avail, "running", [12])] },
    hostFault: { local: { host_agent_activity: { delayMs: 4_000 } } },
  });
  await expect(line(page, AG.avail)).toHaveText("Đang đọc…");
  await expect(line(page, AG.avail)).toHaveText("Đang chạy · 12 phút", { timeout: 10_000 });
  await setFake(page, { hostFault: {}, agentActivityError: { code: "internal", message: "activity broke" } });
  await page.clock.runFor(10_500);
  for (const id of [AG.avail, AG.avail2, AG.paused]) await expect(line(page, id)).toHaveText("Chưa đọc được hoạt động");
  await expect(giveBtn(page, name(AG.avail2)).first()).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // the next read that works brings the line back
  await setFake(page, { agentActivityError: undefined });
  await page.clock.runFor(10_500);
  await expect(line(page, AG.avail)).toHaveText(/^Đang chạy/);
});

test("the figures line stays while the activity is read and after a read that failed (AC91)", async ({ page }) => {
  await boardAt(page, {
    agentActivity: { agents: [act(AG.avail, "running", [12])] },
    hostFault: { local: { host_agent_activity: { delayMs: 4_000 } } },
  });
  const unchanged = async () => {
    await expect(page.getByText(FIGURES_TOTALS)).toBeVisible();
    await expect(page.getByText(W.figuresNote)).toHaveCount(0);
  };
  await expect(line(page, AG.avail)).toHaveText("Đang đọc…");
  await unchanged();
  await expect(line(page, AG.avail)).toHaveText("Đang chạy · 12 phút", { timeout: 10_000 });
  await setFake(page, { hostFault: {}, agentActivityError: { code: "internal", message: "activity broke" } });
  await page.clock.runFor(10_500);
  await expect(line(page, AG.avail)).toHaveText("Chưa đọc được hoạt động");
  await unchanged();
});

test("on a host without the cap the Board is as before, shows no error and does not ask again", async ({ page }) => {
  await boardAt(page, {});
  for (const id of [AG.avail, AG.avail2, AG.paused]) await expect(line(page, id)).toHaveText(W.activity);
  await expect(page.getByText(W.figuresNote)).toBeVisible();
  await expect(page.getByText(FIGURES_TOTALS)).toHaveCount(0);
  await expect.poll(() => asked(page)).toBeGreaterThan(0);
  const from = await mark(page);
  await page.clock.runFor(35_000);
  expect(await asked(page, from)).toBe(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the activity is read again every 10 s while Bảng agent is shown in a visible window, and nothing else is", async ({ page }) => {
  await boardAt(page, { agentActivity: true });
  await expect(line(page, AG.avail)).toHaveText("Chưa biết hoạt động");
  // settled: a read of the Board that is still answering is not one "by the clock"
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await snap(page));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  const others = await snap(page);
  let from = await mark(page);
  await page.clock.runFor(30_000);
  await expect.poll(() => asked(page, from)).toBeGreaterThanOrEqual(2);
  expect(await asked(page, from)).toBeLessThanOrEqual(4);
  expect(await snap(page)).toEqual(others);
  await visibility(page, true);
  await page.clock.runFor(1_000);
  from = await mark(page);
  await page.clock.runFor(60_000);
  expect(await asked(page, from)).toBe(0);
  await visibility(page, false);
  await page.clock.runFor(10_500);
  await expect.poll(() => asked(page, from)).toBeGreaterThan(0);
  await layouts(page)
    .getByRole("button", { name: /^Danh sách/ })
    .click();
  from = await mark(page);
  await page.clock.runFor(60_000);
  expect(await asked(page, from)).toBe(0);
  await onlyBoard(page, []);
});

test("with the app in English the activity lines and the figures' note are English", async ({ page }) => {
  const t = (key: string) => (en as Record<string, string>)[key] ?? key;
  await page.clock.install({ time: NOW });
  await installTauri(
    page,
    boardWorld({
      agentActivity: {
        agents: [act(AG.avail, "running", [12, 3], { endedAt: ago(180), outcome: "failed" }), act(AG.avail2, "idle", [], { endedAt: ago(0) })],
      },
    } as unknown as World) as unknown as Fake,
  );
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.lang", "en");
    localStorage.setItem("iketerm.agentsLayout", "tasks");
  });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Bảng agent"), exact: true })
    .click();
  const vietnamese = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
  await expect(line(page, AG.avail2)).toHaveText("Runs nothing · Last run: just now");
  await expect(line(page, AG.avail)).not.toHaveText(vietnamese);
  await expect(line(page, AG.paused)).toHaveText("Activity not known");
  await expect(page.getByText("Totals of the headless runs.")).toBeVisible();
  await setFake(page, { agentActivityError: { code: "internal", message: "activity broke" } });
  await page.clock.runFor(10_500);
  await expect(line(page, AG.avail)).toHaveText("Activity could not be read");
});
