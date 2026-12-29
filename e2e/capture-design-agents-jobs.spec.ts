import { expect, test, type Page } from "@playwright/test";
import { saveFrame, t } from "./design-frame";
import { type Fake } from "./mock";
import { DATA, FEATURE, NAMES, agents, column, jobScene, scene, stage } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's gates and jobs (flows J1–J8 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-jobs --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const rest = (page: Page) => page.mouse.move(1, 1);
// the job ran in the "Deliver ticket DEMO-412" tab (seq 1; seq 0 is the tab the app opens): only that tab shows it
const own = { tabSeq: 1 };
const bar = (c: ReturnType<Page["locator"]>) => c.getByRole("img", { name: new RegExp(`^${t("Giai đoạn {n} trên {total}", { n: "\\d+", total: "\\d+" })}$`) });

test("agents.jobs.gate", async ({ page }) => {
  const c = await jobScene(
    page,
    [stage(1, "GATE", { gate: "Approve the spec and the plan", results: [{ role: "Business Analyst", summary: "6 acceptance criteria", findings: [] }] })],
    own,
  );
  await saveFrame(page, "agents.jobs.gate", {
    J3: bar(c),
    J4: c.getByRole("button", { name: /^Approve, run stage 2/ }),
  });
});

test("agents.jobs.failed", async ({ page }) => {
  const c = await jobScene(page, [stage(1, "FAILED")], own);
  await saveFrame(page, "agents.jobs.failed", {
    J5: c.getByRole("button", { name: /^Run stage 1 again/ }),
  });
});

test("agents.jobs.manual", async ({ page }) => {
  const c = await jobScene(page, [stage(1, "DONE"), stage(2, "DONE"), stage(3, "DONE")], own);
  await saveFrame(page, "agents.jobs.manual", {
    J6: c.getByRole("button", { name: /^Mark stage 4 done/ }),
  });
});

// saving a frame rewrites an .html file under the Vite root, which reloads the page: one frame per test
async function finished(page: Page) {
  const manual = FEATURE.stages.filter((st) => st.mode === "manual").map((st) => st.id);
  const done = FEATURE.stages.map((st, i) => (st.mode === "manual" ? null : stage(i + 1, "DONE"))).filter(Boolean) as object[];
  return jobScene(page, done, { ...own, manualDone: manual });
}

test("agents.jobs.done", async ({ page }) => {
  const c = await finished(page);
  await saveFrame(page, "agents.jobs.done", { J7: c.getByRole("button", { name: /^Close job/ }) });
});

test("agents.jobs.flow", async ({ page }) => {
  const c = await finished(page);
  await c.getByRole("button", { name: "View job" }).click();
  await expect(page.getByRole("group", { name: t("Luồng") })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.jobs.flow", { J8: page.getByRole("group", { name: t("Luồng") }) });
});

async function gateRule(page: Page) {
  // a gate rule of the Library holds the "Tidy sidebar CSS" session's finished run (session d)
  const rule = {
    id: "g1",
    repo: "/r/app",
    workflow: "feature",
    label: "Waiting for plan approval",
    field: "status",
    equals: "GATE1",
    show: "plan.summary",
    actions: [
      { label: "Approve", prompt: 'approve the plan. Run {{workflow}} again with gate1="approved" for run {{runId}}.' },
      { label: "Reject", prompt: "Reject run {{runId}}. Reason: " },
    ],
  };
  const run = {
    id: "wf_9",
    name: "feature",
    status: "completed",
    summary: "",
    phases: ["Plan"],
    agents: [],
    updated: Date.now() - 30_000,
    result: { stage: "gate1", status: "GATE1", plan: { summary: "3 files changed, risk HIGH: the date parser" } },
  };
  await scene(page, { gateRules: JSON.stringify([rule]), jobs: null } as Fake, {
    activity: { ...DATA.activity, d: { subagents: [], tasks: [], workflows: [run] } },
  });
  await agents(page);
  const c = column(page, "Cần bạn").getByRole("article", { name: NAMES.idle });
  await expect(c).toBeVisible({ timeout: 8000 });
  await rest(page);
  return c;
}

test("agents.jobs.gate-rule", async ({ page }) => {
  const c = await gateRule(page);
  await saveFrame(page, "agents.jobs.gate-rule", {
    J1: c.getByRole("button", { name: /^Approve/ }),
  });
});

test("agents.jobs.gate-result", async ({ page }) => {
  const c = await gateRule(page);
  await c.getByRole("button", { name: t("Xem kết quả") }).click();
  const details = page.getByRole("complementary", { name: t("Chi tiết") });
  await expect(details).toContainText("risk HIGH", { timeout: 15_000 });
  await page.waitForTimeout(800);
  await rest(page);
  await saveFrame(page, "agents.jobs.gate-result", { J2: details.getByText(/risk HIGH/) });
});
