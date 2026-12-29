import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import { setViec, type Fake } from "./mock";
import { FAKE } from "./design-agents";
import { AG, AGENTS, HOST_ROLES, ID, ikeUse, repoUse, team, dept, WORKFLOWS } from "./org";
import { boardWorld, giveDlg, grp, toAgent, toTeam, v15, viec } from "./board";
import { ownName } from "./org";

/**
 * Not a test: IKE-238, V1-4 (IKE-310). The Việc screen of the Agents module: the board, the detail page, the import dialog and the
 * not-ready state (docs/v1-4-desktop-board-spec.md 13.7 step 7). Mock data only (`viec` of e2e/mock.ts).
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-viec --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);
const T0 = "2026-12-13T09:00:00Z";

const item = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  key: `VIEC-${id.slice(3).toUpperCase()}`,
  type: "task",
  parent: null,
  title: `Title ${id.slice(3)}`,
  description: "",
  criteria: "",
  status,
  rev: 1,
  priority: 0,
  labels: [],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: null,
  repoId: null,
  decidedBy: "desktop",
  deciderId: "d1",
  decidedAt: T0,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
const card = (id: string, status: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  item: item(id, status, over),
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
  ...extra,
});

/** The app on the Agents view, Việc board layout, with the loose session and the GitHub issue of the shared scene. */
async function open(page: Page, viec: NonNullable<Fake["viec"]>, remembered = false, extra: Record<string, unknown> = {}) {
  await page.addInitScript((seen) => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    if (seen) localStorage.setItem("iketerm.viecSeen", "1");
  }, remembered);
  // a background session in a folder of its own, linked to no Việc: it shows under "loose sessions"
  const background = [{ sessionId: "bg9", id: "9a8b7c6d", pid: null, cwd: "/w/other", name: "Nightly audit", status: "busy" }];
  await bootApp(page, { ...FAKE, jobs: null, background, viec, ...extra } as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  const view = page.getByTestId("viec-view");
  await expect(view).toBeVisible({ timeout: 15000 });
  return view;
}

const newest = {
  task: "tk-1",
  state: "running",
  createdAt: T0,
  execution: { id: "ex-1", attempt: 2, observed: "running", outcome: null, runPhase: "running", failure: null, startedAt: T0, endedAt: null },
  run: null,
};

test("agents.viec.board", async ({ page }) => {
  const view = await open(page, {
    cards: [
      card("wi-b", "backlog", { title: "Tidy the login copy" }),
      card("wi-t", "todo", { title: "Fix the date filter", repo: "app" }),
      card(
        "wi-d",
        "doing",
        { title: "Crash when loading a large file", source: { tracker: "github", key: "#12", url: "https://github.com/o/r/issues/12" } },
        {
          needsYou: true,
          why: ["gate_pending"],
          newest,
          linked: 1,
          cost: { usd: 1.2345, runs: 3, costed: 2, pruned: 0 },
        },
      ),
      card("wi-r", "review", { title: "Add CSV export" }, { pr: "https://github.com/o/r/pull/7", cost: { usd: 0.5, runs: 2, costed: 2, pruned: 0 } }),
      card("wi-x", "done", { title: "Update the sidebar CSS" }),
    ],
  });
  await view
    .getByRole("switch", { name: t("Cột Chờ xếp"), exact: true })
    .or(view.getByRole("button", { name: t("Cột Chờ xếp"), exact: true }))
    .first()
    .click();
  await expect(view.getByRole("region", { name: t("Chờ xếp"), exact: true })).toContainText("Tidy the login copy", { timeout: 8000 });
  await expect(page.getByRole("region", { name: t("Phiên chưa gắn ticket") }).getByText("Nightly audit")).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.board", {
    T13: view.locator('[data-testid="viec-card"][data-id="wi-d"]').getByTestId("viec-need"),
    T14: view.getByRole("region", { name: t("Chờ xếp"), exact: true }),
    T16: view.getByRole("button", { name: t("Việc mới…"), exact: true }),
  });
});

test("agents.viec.detail", async ({ page }) => {
  const a = card(
    "wi-a",
    "doing",
    { title: "Fix the date filter", description: "The filter is off by one day in UTC+7.", criteria: "A test fails before the fix and passes after." },
    {
      needsYou: true,
      why: ["gate_pending"],
      newest,
      linked: 1,
      cost: { usd: 1.5, runs: 2, costed: 2, pruned: 0 },
    },
  );
  const step = (key: string, title: string, state: string, gate = false) => ({ key, title, state, gate, task: null });
  await open(page, {
    cards: [a],
    details: {
      "wi-a": {
        card: a,
        tasks: [{ id: "tk-1", title: "Fix the date filter", desired: "active", state: "running", createdAt: T0, updatedAt: T0 }],
        runs: [
          {
            id: "r1",
            task: "tk-1",
            attempt: 1,
            desired: "stopped",
            observed: "exited",
            outcome: "succeeded",
            runPhase: null,
            mode: "headless",
            runtime: "claude",
            startedAt: T0,
            endedAt: T0,
            exitCode: 0,
            costUsd: 1,
            turns: 3,
            failure: null,
            limitKind: null,
            limitResetsAt: null,
          },
          {
            id: "r2",
            task: "tk-1",
            attempt: 2,
            desired: "active",
            observed: "running",
            outcome: null,
            runPhase: "running",
            mode: "headless",
            runtime: "claude",
            startedAt: T0,
            endedAt: null,
            exitCode: null,
            costUsd: 0.5,
            turns: 1,
            failure: null,
            limitKind: null,
            limitResetsAt: null,
          },
        ],
        plans: [
          {
            id: "pl-1",
            task: "tk-1",
            state: "proposed",
            createdAt: T0,
            steps: [step("s1", "Parse the date in local time", "done"), step("s2", "Add a test for UTC+7", "pending", true)],
            stepsCut: false,
          },
        ],
        gates: [
          {
            id: "gt-1",
            task: "tk-1",
            kind: "stage",
            state: "pending",
            execution: null,
            createdAt: T0,
            decidedAt: null,
            decidedBy: null,
            run: "wr-1",
            stage: "ship",
            label: "Ship the fix",
            push: null,
          },
        ],
        wfruns: [{ id: "wr-1", name: "Fix a bug", state: "running", task: "tk-1", startedAt: T0, endedAt: null, stages: [{ id: "ship", state: "running" }] }],
        prs: [],
        diffTask: null,
        cut: [],
      },
    },
    events: {
      "wi-a": [
        { seq: 2, ts: T0, day: "2026-12-13", type: "item.moved", data: { from: "todo", to: "doing" } },
        { seq: 1, ts: T0, day: "2026-12-13", type: "item.created", data: { title: "Fix the date filter" } },
      ],
    },
    audit: {
      "wi-a": {
        rows: [
          {
            num: 2,
            id: "au-2",
            at: T0,
            hostUid: "h1",
            kind: "item.moved",
            actor: "desktop:ana",
            deciderId: "d1",
            targetKind: "item",
            targetId: "wi-a",
            item: "wi-a",
            task: null,
            execution: null,
            from: "todo",
            to: "doing",
            revBefore: 1,
            revAfter: 2,
            outcome: null,
            keyed: true,
            cpFirst: null,
            cpLast: null,
            cpCount: null,
          },
        ],
        flag: { tamperEvident: false, reasons: ["no key store on this machine"], keyKind: "file" },
      },
    },
  });
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-A" }), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Mở chi tiết") }).click();
  const detail = page.getByTestId("viec-detail");
  await expect(detail).toContainText("Add a test for UTC+7", { timeout: 15000 });
  await detail.getByRole("button", { name: t("Dòng thời gian") }).click();
  await expect(detail).toContainText("from todo", { timeout: 15000 });
  await expect(detail.getByTestId("viec-audit-flag")).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.viec.detail", {
    T15: detail.getByTestId("viec-run-cost-r1"),
  });
});

test("agents.viec.import", async ({ page }) => {
  await open(page, { cards: [card("wi-t", "todo", { title: "Fix the date filter" })] });
  await page
    .getByRole("group", { name: t("Ticket hay Việc") })
    .getByRole("button", { name: "Ticket", exact: true })
    .click();
  await page.getByRole("checkbox", { name: t("Chọn {key}", { key: "#12" }) }).check({ timeout: 10000 });
  await page.getByRole("button", { name: t("Nhập thành Việc… ({n})", { n: 1 }) }).click();
  const dialog = page.getByTestId("viec-import");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.viec.import", {
    T17: dialog.getByRole("button", { name: t("Nhập"), exact: true }),
  });
});

test("agents.viec.not-ready", async ({ page }) => {
  const view = await open(page, { cards: [card("wi-t", "todo", { title: "Fix the date filter" }), card("wi-d", "doing", { title: "Add CSV export" })] }, true);
  await expect(view.getByText("Fix the date filter", { exact: true })).toBeVisible({ timeout: 8000 });
  await setViec(page, { down: "no_host" });
  await expect(page.getByTestId("viec-not-ready")).toBeVisible({ timeout: 20000 });
  await rest(page);
  await saveFrame(page, "agents.viec.not-ready", { T18: page.getByTestId("viec-not-ready") });
});

test("agents.viec.give", async ({ page }) => {
  // a Chưa giao Việc with a repo; the board pages its description and criteria empty, `host_item_get` answers them
  await open(
    page,
    {
      cards: [
        card("wi-g", "todo", {
          title: "Fix the date filter",
          repo: "/r/app",
          repoId: "/r/app",
          description: "The filter is off by one day in UTC+7.",
          criteria: "A test fails before the fix and passes after.",
          rev: 7,
        }),
      ],
      hostRules: true,
    },
    false,
    // the host has the cap `wfrun.item` and lists one workflow: the dialog offers the route choice
    {
      hostWorkflows: true,
      hostItemStart: true,
      wfWorkflows: [{ id: "wf-feature", name: "Feature to MR", description: "", stages: 2, steps: 3, builtin: false }],
    },
  );
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-G" }), exact: true }).click();
  await page.getByTestId("viec-give").click();
  const dialog = page.getByTestId("viec-give-dialog");
  await expect(dialog).toBeVisible();
  // the route choice lists the workflow and "Không dùng quy trình" is chosen; the read of host_item_get has answered: the text holds the description and the button is on
  await expect(dialog.getByTestId("viec-give-route-wf-feature")).toBeVisible({ timeout: 10000 });
  await expect(dialog.getByTestId("viec-give-route-none")).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByTestId("viec-give-text")).toContainText("The filter is off by one day in UTC+7.", { timeout: 10000 });
  await expect(dialog.getByTestId("viec-give-confirm")).toBeEnabled({ timeout: 10000 });
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.viec.give", {
    T19: dialog.getByTestId("viec-give-no-setup"),
  });
});

test("agents.viec.left-open", async ({ page }) => {
  // a closed (Xong) Việc whose newest linked workflow run is still running: the detail warns (V1-5 AC39)
  await open(page, {
    cards: [
      card(
        "wi-l",
        "done",
        { title: "Update the sidebar CSS" },
        { newest: { task: "tk-9", state: "running", createdAt: T0, execution: null, run: { id: "wr-9", state: "running" } } },
      ),
    ],
    hostRules: true,
  });
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-L" }), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Mở chi tiết") }).click();
  const detail = page.getByTestId("viec-detail");
  await expect(detail).toBeVisible({ timeout: 15000 });
  await expect(detail.getByRole("button", { name: t("Nối Lượt giao…") })).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.viec.left-open", {
    T19: detail.getByTestId("viec-run-left-open"),
  });
});

// ---- the typed assignee (V2-7, IKE-347). Flow ids as in docs/design/manifest.js: T24 the picker and its kinds, T25 the fallback to the text box on a host
// without `item_assignee`, T26 the detail of a typed assignee.

const host = (over: Record<string, unknown> = {}) => ({
  hostRoles: HOST_ROLES,
  agentDefs: { agents: AGENTS },
  teams: [team()],
  departments: [dept()],
  uses: [ikeUse(), ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined, folders: ["/r/web"] }), repoUse()],
  wfWorkflows: WORKFLOWS,
  ...over,
});
const groupOf = (d: ReturnType<Page["getByRole"]>) => d.getByRole("group", { name: t("Người nhận"), exact: true });
const kindBtn = (d: ReturnType<Page["getByRole"]>, vi: string) =>
  groupOf(d)
    .getByRole("radio", { name: t(vi), exact: true })
    .or(groupOf(d).getByRole("button", { name: t(vi), exact: true }))
    .first();

test("agents.viec.picker", async ({ page }) => {
  await open(page, { cards: [card("wi-a", "todo", { title: "Fix the date filter" })] }, false, host());
  await page.getByRole("button", { name: t("Việc mới…"), exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(groupOf(d)).toBeVisible();
  await kindBtn(d, "Agent").click();
  await expect(d).toContainText(t("chưa Sẵn sàng"));
  await rest(page);
  await saveFrame(page, "agents.viec.picker", { T24: groupOf(d) });
});

test("agents.viec.picker.use", async ({ page }) => {
  await open(page, { cards: [card("wi-a", "todo", { title: "Fix the date filter" })] }, false, host());
  await page.getByRole("button", { name: t("Việc mới…"), exact: true }).click();
  const d = page.getByRole("dialog");
  await kindBtn(d, "Cách dùng quy trình").click();
  await expect(d).toContainText(t("quy trình đã mất"));
  await rest(page);
  await saveFrame(page, "agents.viec.picker.use", { T24: groupOf(d) });
});

test("agents.viec.assignee", async ({ page }) => {
  const a = card("wi-a", "doing", { title: "Fix the date filter", assignee: "UX/UI Designer", assigneeTarget: { kind: "agent", id: AG.paused } });
  await open(page, { cards: [a] }, false, host());
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-A" }), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Mở chi tiết") }).click();
  const detail = page.getByTestId("viec-detail");
  await expect(detail).toBeVisible({ timeout: 15000 });
  await expect(detail).toContainText(t("Đang tạm dừng"));
  await rest(page);
  await saveFrame(page, "agents.viec.assignee", { T26: detail.getByText(t("Đang tạm dừng")).first() });
});

test("agents.viec.picker.fallback", async ({ page }) => {
  await open(page, { cards: [card("wi-a", "todo", { title: "Fix the date filter" })], typedOff: true }, false, { ...host(), itemAssignee: true });
  await page.getByRole("button", { name: t("Việc mới…"), exact: true }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel(t("Tiêu đề"), { exact: true }).fill("Try the picker");
  await kindBtn(d, "Agent").click();
  await d
    .getByText(/Product Owner/)
    .first()
    .click();
  await d.getByRole("button", { name: t("Lưu"), exact: true }).click();
  await expect(d.getByText(t("host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới"))).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.viec.picker.fallback", { T25: d.getByLabel(t("Người làm"), { exact: true }) });
});

// ---- the Agent Board, the give from it, the question on leaving Chờ xếp, the card mark and the Roles in the V1-5 dialog (V2-8, IKE-350). Frame names are the QA's; the flow
// ids are placeholders the EM maps in docs/design/manifest.js: B1 the board (groups, rows, figures, held Việc), B2 its window and refresh, B3 the state line of a host that
// does not accept the Desktop, B4 the give dialog with its list, B5 the write done with "Giao để chạy…", B6 the question with a rule line, B7 the question with "Chuyển và giao…"
// off, B8 the mark on a card, B9 the Roles of each workflow in the V1-5 dialog.

// the frames run in English: the locators of e2e/board.ts speak Vietnamese, these go through `t`
const giveBtn = (page: Page, name: string) => page.getByRole("button", { name: t("Giao Việc cho {name}", { name }), exact: true }).first();
const readChooser = async (page: Page) => {
  await giveDlg(page)
    .getByRole("button", { name: t("Đọc danh sách"), exact: true })
    .click();
  await expect(chooser(page)).toBeVisible();
};
const chooser = (page: Page) => giveDlg(page).getByRole("listbox");
const viecOption = (page: Page, key: string) => chooser(page).getByRole("option", { name: new RegExp(`\\b${key}\\b`) });
const question = (page: Page, key: string) => page.getByRole("dialog", { name: t("Chuyển {key} ra khỏi Chờ xếp?", { key }), exact: true });

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const boardHost = (over: Record<string, unknown> = {}) => ({
  ...FAKE,
  jobs: null,
  ...boardWorld({
    evals: {
      oldest: "2026-12-01T00:00:00Z",
      role: [
        grp(AG.avail, { runs: 12, succeeded: 9, failed: 2, costUsd: 3.4, costed: 12 }),
        grp(AG.avail2, { runs: 3, succeeded: 3, costUsd: 0.6, costed: 3 }),
      ],
    },
    uses: [ikeUse()],
    // V3-3: the line of what each agent runs now
    agentActivity: {
      agents: [
        {
          role: AG.avail,
          now: "running",
          going: [12, 3].map((m) => ({ execution: `ex-${m}`, task: `tk-${m}`, startedAt: ago(m), state: "running" })),
          last: { endedAt: ago(180), outcome: "failed" },
        },
        { role: AG.avail2, now: "idle", going: [], last: { endedAt: ago(1500), outcome: "succeeded" } },
      ],
    },
    wfFull: {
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
            ],
          },
        ],
      },
    },
    ...over,
  }),
});
async function openBoardFrame(page: Page, fake: Record<string, unknown>, layout = "tasks") {
  await page.addInitScript((l) => {
    localStorage.setItem("iketerm.agentsLayout", l);
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  }, layout);
  await bootApp(page, fake as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
}
const boardCards = () => [
  viec(1, "doing", { ...toAgent(AG.avail), title: "Fix the date filter" }),
  viec(2, "review", { ...toTeam(), title: "Update the sidebar CSS" }, { needsYou: true }),
  viec(3, "backlog", { ...toAgent(AG.avail), title: "Draft the release notes" }),
  viec(4, "todo", { title: "Plan the next sprint" }),
];

test("agents.board", async ({ page }) => {
  await openBoardFrame(page, boardHost({ viec: { hostRules: true, cards: boardCards() } }));
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Bảng agent"), exact: true })
    .click();
  const dept = page.getByRole("region", { name: "Kỹ thuật", exact: true });
  await expect(dept).toContainText("VIEC-1", { timeout: 15000 });
  await expect(dept.getByTestId("board-activity").filter({ hasText: t("Đang chạy") })).not.toHaveCount(0);
  await rest(page);
  await saveFrame(page, "agents.board", {
    T29: dept,
    T30: page.getByRole("group", { name: t("Khoảng thời gian của số liệu"), exact: true }),
    T31: dept.getByTestId("board-held"),
    T32: page.getByRole("button", { name: t("Làm mới"), exact: true }),
  });
});

test("agents.board.state", async ({ page }) => {
  await openBoardFrame(page, boardHost({ agentDefsError: { code: "forbidden", message: "This Desktop is not accepted by the host yet." } }));
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Bảng agent"), exact: true })
    .click();
  await expect(page.getByText("This Desktop is not accepted by the host yet.")).toBeVisible({ timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.board.state", { T28: page.getByRole("button", { name: t("Thử lại"), exact: true }) });
});

test("agents.board.give", async ({ page }) => {
  await openBoardFrame(page, boardHost({ viec: { hostRules: true, cards: boardCards() } }));
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Bảng agent"), exact: true })
    .click();
  await giveBtn(page, ownName(AG.avail2)).click();
  await readChooser(page);
  await viecOption(page, "VIEC-4").click();
  await rest(page);
  await saveFrame(page, "agents.board.give", { T33: chooser(page) });
});

test("agents.board.given", async ({ page }) => {
  await openBoardFrame(page, boardHost({ viec: { hostRules: true, cards: boardCards() } }));
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Bảng agent"), exact: true })
    .click();
  await giveBtn(page, ownName(AG.avail2)).click();
  await readChooser(page);
  await viecOption(page, "VIEC-4").click();
  await giveDlg(page)
    .getByRole("button", { name: t("Giao"), exact: true })
    .click();
  const run = giveDlg(page).getByRole("button", { name: t("Giao để chạy…"), exact: true });
  await expect(run).toBeVisible({ timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.board.given", { T33: chooser(page), T35: run });
});

async function openQuestion(page: Page, over: Record<string, unknown>, target: Record<string, unknown> = toAgent(AG.avail)) {
  const cards = [viec(1, "backlog", { ...target, title: "Draft the release notes" }), viec(2, "todo", { title: "Plan the next sprint" })];
  await open(page, { cards, hostRules: true }, true, boardHost({ ...over, viec: { hostRules: true, cards } }));
  await page
    .getByRole("switch", { name: t("Cột Chờ xếp"), exact: true })
    .or(page.getByRole("button", { name: t("Cột Chờ xếp"), exact: true }))
    .first()
    .click();
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-1" }), exact: true }).click();
  await page.getByRole("menuitem", { name: t("Chuyển sang {status}", { status: t("Chưa giao") }) }).click();
}

test("agents.viec.leave", async ({ page }) => {
  await openQuestion(page, { rules: [rule("armed")] });
  const q = question(page, "VIEC-1");
  await expect(q).toContainText(t("Cột Chưa giao có quy tắc đã duyệt: chuyển có thể bắt đầu một lần chạy."), { timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.viec.leave", { T37: q, T38: q.getByTestId("leave-backlog-rule") });
});

test("agents.viec.leave.off", async ({ page }) => {
  await openQuestion(page, { rules: [] }, toAgent(AG.paused));
  const go = question(page, "VIEC-1").getByRole("button", { name: t("Chuyển và giao…"), exact: true });
  await expect(go).toBeDisabled({ timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.viec.leave.off", { T38: go });
});

test("agents.viec.mark", async ({ page }) => {
  const cards = [
    viec(1, "todo", { ...toAgent(AG.paused), title: "Fix the date filter" }),
    viec(2, "todo", { assignee: "Old", assigneeTarget: { kind: "agent", id: "ghost-role" }, title: "Plan the next sprint" }),
  ];
  await open(page, { cards, hostRules: true }, true, boardHost({ viec: { hostRules: true, cards } }));
  const c = page.locator('[data-testid="viec-card"][data-id="wi-1"]');
  await expect(c.getByTestId("viec-card-mark")).toContainText(t("Đang tạm dừng"), { timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.viec.mark", { T39: c });
});

test("agents.viec.give.roles", async ({ page }) => {
  const cards = [viec(1, "todo", { ...toAgent(AG.avail), title: "Fix the date filter" })];
  await open(page, { cards, hostRules: true }, true, boardHost({ viec: { hostRules: true, cards } }));
  await page.getByRole("button", { name: t("Thao tác của {key}", { key: "VIEC-1" }), exact: true }).click();
  await page.getByTestId("viec-give").click();
  const d = v15(page);
  await expect(d).toContainText(t("Lượt giao này không có Role, nên không chạy dưới giới hạn của agent."), { timeout: 15000 });
  await expect(d.getByTestId("viec-give-roles")).toContainText(t("Đang tạm dừng"), { timeout: 15000 });
  await rest(page);
  await saveFrame(page, "agents.viec.give.roles", { T36: d });
});

const rule = (state: string) => ({
  repo: "/r/app",
  status: "todo",
  workflow: "feature-delivery",
  prompt: "go",
  rule: { permissions: { allow: ["Read"] }, limits: { maxSeconds: 60 } },
  state,
});
