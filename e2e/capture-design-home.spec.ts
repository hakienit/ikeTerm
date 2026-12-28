import { expect, test, type Page } from "@playwright/test";
import { isMacRun } from "./mac";
import { bootApp, saveFrame, t } from "./design-frame";
import { callsTo, stagePushGate, type Fake } from "./mock";
import { card, hostRole } from "./org";

/**
 * Not a test: IKE-238. The frames of Trang chủ (V3-1, flows H1 to H5 and H8 of docs/agents-view.html; H6 and H7 have no screen of
 * their own). Mock data only. Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-home --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const task = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  prompt: "",
  cwd: "/r/app",
  repo: "/r/app",
  desired: "active",
  observed: "succeeded",
  createdAt: ago(200),
  updatedAt: ago(20),
  legacy: null,
  ...over,
});
const run = (id: string, name: string, over: Record<string, unknown> = {}, manual = false) => ({
  id,
  workflowId: "wf",
  name,
  taskId: `tk-root-${id}`,
  state: "running",
  ticket: "",
  createdAt: ago(60),
  decidedBy: "desktop",
  trace: {},
  stages: [{ id: `${id}-s1`, name: "Read through", state: "running", round: 0, manual, steps: [{ id: "a", role: "ba", state: "running" }] }],
  ...over,
});
const remote = (over: Record<string, unknown> = {}) => ({ workflows: [], runs: [], gates: [], tasks: [], ...over });
const host = (id: string, name: string) => ({ id, name, destination: `me@${name}.example` });

async function open(page: Page, fake: Record<string, unknown>) {
  await bootApp(page, { hostWorkflows: true, wfWorkflows: [], viec: { cards: [] }, ...fake } as Fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: t("Trang chủ") })
    .click();
  await page.mouse.move(1, 1);
  return page.getByTestId("home");
}

/** Trang chủ with every kind of row that can wait; the running run of this machine has its Việc and an agent going in it (V3-3). */
async function openFull(page: Page) {
  await bootApp(page, {
    hostWorkflows: true,
    wfWorkflows: [],
    hosts: [host("h1", "build-01")],
    agents: { 4000: { status: "waiting", waitingFor: "permission prompt", sessionId: "s", name: "Fix the date filter" } },
    hostTasks: [
      task("tk-g", "Release the patch"),
      task("tk-t", "Update the docs"),
      task("tk-r", "Write tests", { observed: "running" }),
      task("tk-root-wr-l", "Login review", { observed: "running", repo: null }),
    ],
    wfRuns: [run("wr-m", "Check the translation", {}, true), run("wr-p", "Fix the login page"), run("wr-l", "Review the login flow")],
    wfGates: [
      { id: "gt-r", taskId: "tk-g", kind: "before_run", state: "pending", execution: null, createdAt: ago(6), decidedAt: null, decidedBy: null },
      stagePushGate({ taskId: "tk-root-wr-p", run: "wr-p", stage: "wr-p-s1", state: "approved", createdAt: ago(15) }, { error: "remote rejected" }),
    ],
    api: {
      tokens: [],
      requests: [{ id: "rq-1", tokenId: "ci", tokenName: "ci-bot", kind: "task", body: { title: "Rerun the checks" }, state: "pending", createdAt: ago(3) }],
    },
    plans: { h1: [{ id: "pl-1", taskId: "tk-p", state: "proposed", execution: null, createdAt: ago(8) }] },
    remote: {
      h1: remote({
        tasks: [task("tk-p", "Clean old logs"), task("tk-f", "Bump a library", { observed: "failed", updatedAt: ago(180) })],
        runs: [run("wr-n", "Nightly review")],
        requests: [],
      }),
    },
    viec: {
      cards: [
        card("wi-1", "doing", { title: "Change the default port", blocked: true, blockedReason: "waits for VIEC-39" }),
        // V3-3: the Việc of the running run's row
        {
          ...card("wi-2", "doing", { key: "VIEC-42", title: "Review the login flow" }),
          newest: { task: "tk-root-wr-l", state: "running", createdAt: ago(12), execution: null, run: null },
          linked: 1,
        },
      ],
    },
    hostRoles: [hostRole("po")],
    agentActivity: {
      agents: [{ role: "po", now: "running", going: [{ execution: "ex-1", task: "tk-l1", run: "wr-l", startedAt: ago(12), state: "running" }] }],
    },
  } as Fake);
  await page.keyboard.press(`${isMacRun ? "Meta" : "Control"}+t`);
  await page.getByRole("option", { name: "Claude" }).first().click();
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(2);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: t("Trang chủ") })
    .click();
  await page.mouse.move(1, 1);
  const home = page.getByTestId("home");
  await expect(home.getByTestId("home-row-viec-wi-1")).toBeVisible();
  for (const id of ["gate-local-gt-r", "request-local-rq-1", "plan-h1-pl-1", "run-local-wr-p"]) await expect(home.getByTestId(`home-row-${id}`)).toBeVisible();
  await expect(home.getByTestId("home-need").locator('[data-testid^="home-row-tab-"]')).toHaveCount(1);
  const running = home.getByTestId("home-row-run-local-wr-l");
  await expect(running.getByTestId("home-viec")).toHaveText("VIEC-42");
  await expect(running.getByTestId("home-agents")).toContainText("Product Owner");
  return home;
}

// flow H2 names every kind of row that can wait: a tab, a gate, a manual stage, a failed push, a Plan, a proposal
test("agents.home", async ({ page }) => {
  const home = await openFull(page);
  await saveFrame(page, "agents.home", {
    H1: home.getByTestId("home-need"),
    H2: home.getByTestId("home-row-run-local-wr-m"),
    H3: home.getByTestId("home-row-run-local-wr-l"),
  });
});

// flow H8: the question before a cancel
test("agents.home.stop", async ({ page }) => {
  const home = await openFull(page);
  await home.getByTestId("home-row-run-local-wr-l").locator("button").nth(1).click();
  await expect(page.locator("[data-confirm]")).toBeVisible();
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.home.stop", { H8: page.locator("[data-confirm]") });
});

// flow H9: a start that waits for a place, and one that was dropped
test("agents.home.waiting", async ({ page }) => {
  const home = await open(page, {
    hostTasks: [
      task("tk-r", "Write the tests", { observed: "running" }),
      task("tk-w", "Update the changelog", { observed: "new" }),
      task("tk-d", "Clean old logs", { observed: "new" }),
    ],
    places: {
      local: {
        limit: 1,
        going: 1,
        waiting: [{ task: "tk-w", request: "rq-1", askedAt: ago(5) }],
        removed: [{ request: "rq-0", task: "tk-d", askedAt: ago(60), removedAt: ago(2), reason: "fence" }],
      },
    },
  });
  await expect(home.getByTestId("home-row-removed-local-rq-0")).toBeVisible();
  await saveFrame(page, "agents.home.waiting", { H9: home.getByTestId("home-row-wait-local-rq-1") });
});

test("agents.home.hosts", async ({ page }) => {
  const home = await open(page, {
    hosts: [host("h1", "build-01"), host("h2", "lab-02"), host("h3", "spare-03")],
    hostConn: { h2: { state: "disconnected" } },
    remote: { h1: remote(), h2: remote(), h3: remote() },
    hostFault: { h1: { "*": { error: "timed out" } }, h3: { gate_list: { error: "database is locked" } } },
  });
  await expect(home.getByTestId("home-host-h3")).toBeVisible();
  await saveFrame(page, "agents.home.hosts", { H4: home.getByTestId("home-host-h1") });
});

test("agents.home.empty", async ({ page }) => {
  const home = await open(page, {});
  await expect(home.getByTestId("home-done")).toContainText(t("Chưa có gì xong trong 24 giờ qua"));
  await saveFrame(page, "agents.home.empty", { H5: home.getByTestId("home-need") });
});
