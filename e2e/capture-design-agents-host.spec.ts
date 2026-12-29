import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";

/**
 * Not a test: IKE-238. The Agents module's host screens: Timeline, the proposal queue and a task's changes, Evaluations, and the
 * "Least busy host" choice (flows L1–L5, L7, L8 of docs/agents-view.html; L6 is agents.notes). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-host --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);
async function open(page: Page, fake: Fake, layout: string) {
  await bootApp(page, fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: layout, exact: true })
    .click();
}

test("agents.host.timeline", async ({ page }) => {
  const ev = (seq: number, day: string, type: string, data: any = {}) => ({ seq, day, ts: `${day}T0${seq % 10}:00:00Z`, session: null, type, data });
  const exited = (seq: number, day: string, title: string, costUsd: number | null) =>
    ev(seq, day, "execution.exited", { title, execution: { outcome: "succeeded", costUsd, turns: 2 } });
  const timeline = [
    exited(1, "2026-12-05", "Old fix", 0.5),
    { ...ev(2, "2026-12-06", "agent.status", { status: "busy" }), session: "27e15b81-36e8" },
    exited(3, "2026-12-07", "Login fix", 0.25),
    exited(4, "2026-12-07", "Shell run", null),
    ev(5, "2026-12-07", "task.created", { title: "Docs", observed: "new", decidedBy: "rule:hm-1", origin: null }),
  ];
  await open(page, { timeline } as Fake, "Timeline");
  const view = page.getByTestId("host-timeline");
  await expect(view.getByTestId("timeline-event").first()).toContainText("task.created", { timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.host.timeline", {
    L1: view.getByTestId("timeline-day").filter({ hasText: "$0.25" }),
  });
});

// saving a frame rewrites an .html file under the Vite root, which reloads the page: one frame per test
async function queued(page: Page) {
  const proposal = {
    id: "req-m",
    tokenId: "monitor:hm-1",
    tokenName: "Nightly issues",
    kind: "run",
    body: { workflow: "wf-fix", task: "Fix DEMO-2", ticket: "DEMO-2", cwd: "/srv/app" },
    state: "pending",
    createdAt: "2026-12-07T10:00:00Z",
  };
  const sub = {
    id: "req-s",
    tokenId: "task:tk-1",
    tokenName: "Fix login",
    kind: "subtask",
    body: { title: "Add a test for UTC+7", prompt: "Write a test that fails before the date fix.", cwd: "/r/app" },
    state: "pending",
    createdAt: "2026-12-07T10:05:00Z",
  };
  await open(
    page,
    {
      hostWorkflows: true,
      wfWorkflows: [],
      wfRuns: [],
      hosts: [{ id: "h1", name: "Build box", destination: "me@build" }],
      remote: {
        h1: { workflows: [{ id: "wf-fix", name: "Fix", description: "", stages: 1, steps: 1, builtin: false }], runs: [], gates: [], requests: [proposal] },
      },
      api: { tokens: [], requests: [sub] },
    } as Fake,
    "Agent tasks",
  );
  const queue = page.getByTestId("api-queue");
  await expect(queue.getByTestId("api-request-req-m")).toContainText("Nightly issues", { timeout: 8000 });
  await rest(page);
  return queue;
}

test("agents.host.queue", async ({ page }) => {
  const queue = await queued(page);
  await saveFrame(page, "agents.host.queue", {
    L2: queue.getByTestId("api-request-req-m").getByText(/Build box/),
    L4: queue.getByTestId("api-request-req-s").getByText("Add a test for UTC+7"),
  });
});

test("agents.host.subtask", async ({ page }) => {
  const queue = await queued(page);
  await queue
    .getByTestId("api-request-req-s")
    .getByRole("button", { name: t("Duyệt") })
    .click();
  const dialog = page.getByTestId("subtask-dialog");
  await expect(dialog.getByTestId("subtask-text")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.host.subtask", { L4: dialog.getByTestId("subtask-text") });
});

test("agents.host.task-review", async ({ page }) => {
  const file = (path: string, more: Record<string, unknown> = {}) => ({
    path,
    status: "M",
    added: 12,
    removed: 3,
    committed: true,
    uncommitted: false,
    ...more,
  });
  await open(
    page,
    {
      hostTasks: [
        {
          id: "tk-1",
          title: "Fix the login error",
          prompt: "The login form shows the wrong error when the password has a space.",
          cwd: "/w/app",
          repo: null,
          desired: "active",
          observed: "succeeded",
          createdAt: "2026-12-07T09:00:00Z",
          updatedAt: "2026-12-07T09:20:00Z",
          legacy: null,
        },
      ],
      review: {
        cwd: "/w/app",
        branch: "main",
        base: "origin/main",
        bases: ["origin/develop", "origin/main"],
        onBase: true,
        blocked: null,
        ahead: 0,
        files: [
          file("src/auth/login.ts", { committed: false, uncommitted: true }),
          file("src/auth/login.test.ts", { status: "?", added: 24, removed: 0, committed: false, uncommitted: true }),
        ],
        forge: "github",
        stamp: "s1",
      },
    } as Fake,
    "Agent tasks",
  );
  const view = page.getByTestId("host-tasks");
  await view.getByTestId("task-tk-1").click();
  const changes = view.getByRole("button", { name: t("Xem thay đổi") });
  await expect(changes).toBeVisible();
  await changes.click();
  const dlg = page.getByTestId("task-review");
  await dlg.getByRole("button", { name: "src/auth/login.ts" }).click();
  await page.waitForTimeout(500);
  await rest(page);
  await saveFrame(page, "agents.host.task-review", { L3: dlg.getByRole("button", { name: t("Tạo PR…") }) });
});

test("agents.host.evaluation", async ({ page }) => {
  const group = (key: string, name: string, o: object = {}) => ({
    key,
    name,
    runs: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    limited: 0,
    lost: 0,
    costUsd: 0,
    costed: 0,
    turns: 0,
    turned: 0,
    seconds: 0,
    timed: 0,
    fixRuns: 0,
    reruns: 0,
    findings: { blocker: 0, high: 0, medium: 0, low: 0 },
    denied: [],
    workflowRuns: 0,
    workflowDone: 0,
    ...o,
  });
  await open(
    page,
    {
      evals: {
        oldest: "2026-12-01T00:00:00Z",
        workflow: [
          group("wf-ship", "Ship", {
            runs: 5,
            succeeded: 3,
            failed: 1,
            lost: 1,
            costUsd: 2,
            costed: 4,
            turns: 40,
            turned: 4,
            seconds: 600,
            timed: 4,
            fixRuns: 1,
            findings: { blocker: 1, high: 2, medium: 0, low: 3 },
            denied: [{ name: "Bash", count: 2 }],
            workflowRuns: 2,
            workflowDone: 1,
          }),
          group("", "", { runs: 2, succeeded: 1, failed: 0, reruns: 1 }),
        ],
        model: [group("default", "default", { runs: 3, succeeded: 3 })],
      },
    } as Fake,
    "Evaluations",
  );
  const ship = page.getByTestId("eval-wf-ship");
  await expect(ship).toContainText("60%", { timeout: 8000 });
  await rest(page);
  await saveFrame(page, "agents.host.evaluation", { L5: ship });
});

test("agents.host.least-busy", async ({ page }) => {
  const wf = { id: "wf-a", name: "Build", description: "", stages: 1, steps: 1, builtin: false };
  await open(
    page,
    {
      hostWorkflows: true,
      wfWorkflows: [wf],
      wfRuns: [],
      hosts: [
        { id: "h1", name: "Build box", destination: "me@build.example" },
        { id: "h2", name: "Spare box", destination: "me@spare.example" },
      ],
      remote: { h1: { workflows: [wf], runs: [], gates: [] }, h2: { workflows: [wf], runs: [], gates: [] } },
      loads: { local: { headless: 2 }, h1: { headless: 1 }, h2: { headless: 3 } },
    } as Fake,
    "Workflow",
  );
  await page
    .getByTestId("workflow-runs")
    .getByRole("button", { name: t("Chạy trên host") })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: t("Chạy ở") }).click();
  await page.getByRole("option", { name: t("Host rảnh nhất") }).click();
  await dialog.getByRole("textbox", { name: t("Thư mục") }).fill("/srv/app");
  await expect(dialog.getByTestId("least-busy")).toContainText("Build box");
  await page.waitForTimeout(500);
  await rest(page);
  await saveFrame(page, "agents.host.least-busy", { L7: dialog.getByTestId("least-busy") });
});

test("agents.host.new-task", async ({ page }) => {
  await open(
    page,
    {
      hostWorkflows: true,
      hosts: [
        { id: "h1", name: "Build box", destination: "me@build.example" },
        { id: "h2", name: "Spare box", destination: "me@spare.example" },
      ],
      remote: { h1: { workflows: [], runs: [], gates: [] }, h2: { workflows: [], runs: [], gates: [] } },
    } as Fake,
    "Agent tasks",
  );
  await page
    .getByTestId("host-tasks")
    .getByRole("button", { name: t("Task mới") })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(600);
  await rest(page);
  await saveFrame(page, "agents.host.new-task", { L7: dialog.getByText(t("Host rảnh nhất")) });
});

// flow L8: a Task whose start waits for a place
test("agents.host.waiting", async ({ page }) => {
  const at = "2026-12-07T10:00:00Z";
  const task = (id: string, title: string, observed: string) => ({
    id,
    title,
    prompt: "Update the changelog for the next release.",
    cwd: "/r/app",
    repo: "/r/app",
    desired: "active",
    observed,
    createdAt: at,
    updatedAt: at,
    legacy: null,
  });
  await open(
    page,
    {
      hostTasks: [task("tk-w", "Update the changelog", "new"), task("tk-r", "Write the tests", "running")],
      places: { local: { limit: 1, going: 1, waiting: [{ task: "tk-w", request: "rq-1", askedAt: at }] } },
    } as Fake,
    "Agent tasks",
  );
  const view = page.getByTestId("host-tasks");
  await view.getByTestId("task-tk-w").click();
  await expect(view.getByTestId("task-detail")).toContainText("Update the changelog for the next release.");
  await rest(page);
  await saveFrame(page, "agents.host.waiting", { L8: view.getByTestId("task-waiting") });
});

// V3-7, flow L9: the record of a run without a terminal, read in "Task"
for (const [id, state] of [
  ["agents.record.done", "kept"],
  ["agents.record.going", "going"],
] as const)
  test(id, async ({ page }) => {
    const at = "2026-12-07T10:00:00Z";
    const task = {
      id: "tk-1",
      title: "Fix the login error",
      prompt: "The login form shows a wrong error when the password has a space.",
      cwd: "/r/app",
      repo: "/r/app",
      desired: "active",
      observed: state === "going" ? "running" : "succeeded",
      createdAt: at,
      updatedAt: at,
      legacy: null,
    };
    const e = (n: number, kind: string, more: Record<string, unknown> = {}) => ({ n, at, kind, ...more });
    const entries = [
      e(1, "text", { text: "I will read the login form first." }),
      e(2, "call", { call: "c1", tool: "Read", text: "src/login.ts" }),
      e(3, "result", { call: "c1", text: "export function login(user: string, password: string) { … }" }),
      e(4, "call", { call: "c2", tool: "Bash", text: "npm test -- login" }),
      ...(state === "going" ? [] : [e(5, "result", { call: "c2", text: "1 failed", error: true })]),
      e(6, "denied", { tool: "WebFetch" }),
      e(7, "gap", { why: "picture", count: 1 }),
      ...(state === "going"
        ? []
        : [e(8, "text", { text: "The password is trimmed before it is sent. Fixed." }), e(9, "end", { outcome: "succeeded", exitCode: 0 })]),
    ];
    await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
    await open(
      page,
      {
        hostTasks: [task],
        executions: {
          "local/tk-1": [
            {
              id: "e1",
              taskId: "tk-1",
              attempt: 1,
              mode: "headless",
              state: state === "going" ? "running" : "succeeded",
              observed: state === "going" ? "running" : "exited",
            },
          ],
        },
        records: { local: { runs: { e1: { state, entries } } } },
      } as unknown as Fake,
      "Agent tasks",
    );
    const view = page.getByTestId("host-tasks");
    await view.getByTestId("task-tk-1").click();
    await view.getByTestId("run-record-e1").click();
    const rows = page.getByTestId("run-record-row");
    await expect(rows).toHaveCount(entries.filter((x) => x.kind !== "result").length);
    await rows.nth(1).locator("button[aria-expanded]").first().click();
    await rest(page);
    await saveFrame(page, id, { L9: rows.first() });
  });

// IKE-389, flow L9: the rows of a fix loop in "Quy trình", the fixer at work and the earlier rounds open
test("agents.record.rounds", async ({ page }) => {
  const at = "2026-12-07T10:00:00Z";
  const steps = (round: number) => [
    { id: "st-a", role: "dev", state: "succeeded", task: `tk-a${round}` },
    { id: "st-b", role: "qa", state: "succeeded", task: `tk-b${round}` },
  ];
  const run = {
    id: "wr-1",
    workflowId: "wf",
    name: "Fix the login error",
    taskId: "tk-root",
    state: "running",
    ticket: "DEMO-2",
    createdAt: at,
    decidedBy: "desktop",
    trace: {},
    stages: [
      {
        id: "build",
        name: "Build",
        state: "running",
        round: 1,
        manual: false,
        steps: steps(1),
        loopTasks: [
          { step: "st-a", round: 0, task: "tk-a0" },
          { step: "st-b", round: 0, task: "tk-b0" },
          { step: ".fix", round: 0, task: "tk-f0" },
          { step: ".fix", round: 1, task: "tk-f1" },
        ],
      },
    ],
  };
  await page.addInitScript(() => localStorage.setItem("iketerm.recordsTold", "1"));
  await open(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [run], records: { local: { runs: {} } } } as unknown as Fake, "Workflow");
  await page.getByTestId("run-wr-1").click();
  const stage = page.getByTestId("run-stage-build");
  await stage.getByRole("button", { name: t("Các vòng trước ({count})").replace("{count}", "3") }).click();
  await expect(stage.getByTestId("run-record-tk-f0")).toBeVisible();
  await rest(page);
  await saveFrame(page, "agents.record.rounds", { L9: stage.getByTestId("run-record-tk-f1") });
});
