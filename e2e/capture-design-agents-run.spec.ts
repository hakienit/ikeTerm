import { expect, test, type Page } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { saveFrame, t } from "./design-frame";
import { agents, scene } from "./design-agents";

/**
 * Not a test: IKE-238. The Agents module's Run workflow dialog (flows W1–W5 of docs/agents-view.html). Mock data only.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-agents-run --workers=1 --timeout=25000 --output /tmp/pw-ag`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const skill = (name: string, path: string) => ({ kind: "skill", name, description: `${name} skill`, whenToUse: null, phases: [], path });
const skills = {
  framework: JSON.stringify({
    version: 1,
    roles: SEED_ROLES.map((r) => (r.id === "ba" ? { ...r, skills: [{ scope: "iketerm", name: "spec-style" }] } : r)),
    workflows: SEED_WORKFLOWS,
    bindings: [],
    repoSkills: { "/r/app": { ba: ["fe-conventions"] } },
  }),
  library: {
    iketerm: { items: [skill("spec-style", "/data/skills/spec-style/SKILL.md")], orchestration: null },
    global: { items: [], orchestration: null },
    "/r/app": { items: [skill("fe-conventions", "/r/app/.claude/skills/fe-conventions/SKILL.md")], orchestration: null },
  },
  skillBodies: { "iketerm:spec-style": "Always write criteria as Given/When/Then.", "repo:fe-conventions": "Use the design tokens." },
};

const open = async (page: Page) => {
  await scene(page, { jobs: null, ...skills } as any);
  await agents(page);
  await page.getByRole("button", { name: t("Chạy quy trình") }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: t("Chạy quy trình") })).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(800);
  return dialog;
};
const own = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("button", { name: t("Của ikeTerm") });

test("agents.run.dialog", async ({ page }) => {
  const dialog = await open(page);
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.run.dialog", {
    W1: dialog.getByRole("heading", { name: t("Chạy quy trình") }),
    W2: dialog.getByText(t("Chạy ở đâu")),
  });
});

test("agents.run.iketerm", async ({ page }) => {
  const dialog = await open(page);
  await own(dialog).click();
  await dialog.getByLabel(t("Quy trình của ikeTerm")).click();
  await page.getByRole("option", { name: /Ticket → MR → live test → close/ }).click();
  const embed = dialog.getByRole("group", { name: t("Skill sẽ nhúng") });
  await expect(embed).toContainText("spec-style · ikeTerm");
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.run.iketerm", {
    W3: dialog.getByText("Spec and plan", { exact: true }),
    W4: embed,
  });
});

test("agents.run.ticket", async ({ page }) => {
  const dialog = await open(page);
  await own(dialog).click();
  const ticket = dialog.getByLabel("Ticket", { exact: true });
  await ticket.fill("#99");
  await dialog.getByRole("button", { name: t("Lấy từ ticket") }).click();
  await expect(dialog.getByText(t("Không đọc được ticket này."))).toBeVisible({ timeout: 8000 });
  await ticket.fill("#12");
  await dialog.getByRole("button", { name: t("Lấy từ ticket") }).click();
  await expect(dialog.getByRole("textbox").last()).toHaveValue(/large file/, { timeout: 8000 });
  await page.mouse.move(1, 1);
  await saveFrame(page, "agents.run.ticket", { W5: ticket });
});

// W6: a failed run goes on from its failed step after a confirm, or starts again from the start
// (saving a frame rewrites an .html file under the Vite root, which reloads the page: one frame per test)
async function failedRun(page: Page) {
  const step = (id: string, state: string, note?: string) => ({ id, role: "dev", state, ...(note ? { note } : {}) });
  const settings = {
    permissions: { mode: "acceptEdits", deny: ["Bash"] },
    limits: { maxTurns: 25, maxSeconds: 600 },
    model: "haiku",
    runtime: "claude",
    maxParallel: 2,
  };
  const failed = {
    id: "wr-2",
    workflowId: "wf",
    name: "Feature to MR",
    taskId: "tk-root",
    state: "failed",
    ticket: "IKE-7",
    createdAt: "2026-12-08T10:00:00Z",
    endedAt: "2026-12-08T10:05:00Z",
    decidedBy: "desktop",
    trace: {},
    settings,
    stages: [
      { id: "build", name: "Build", state: "succeeded", round: 0, manual: false, steps: [step("a", "succeeded")] },
      { id: "check", name: "Testing", state: "failed", round: 0, manual: false, steps: [step("c", "failed", "the host restarted")] },
      { id: "ship", name: "Ship", state: "skipped", round: 0, manual: false, steps: [step("d", "skipped")] },
    ],
  };
  await scene(page, {
    jobs: null,
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf", name: "Feature to MR", description: "", stages: 3, steps: 3, builtin: false }],
    wfRuns: [failed, { ...failed, id: "wr-3", name: "With variables", settings: { ...settings, unkept: true } }],
    hostTasks: [
      {
        id: "tk-root",
        title: "Feature to MR: IKE-7",
        prompt: "Fix the login bug",
        cwd: "/work/app",
        desired: "active",
        observed: "new",
        createdAt: "2026-12-08T10:00:00Z",
        updatedAt: "2026-12-08T10:00:00Z",
      },
    ],
  } as any);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Quy trình"), exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-2").click();
  const goOn = view.getByRole("button", { name: t("Chạy tiếp từ bước hỏng") });
  await expect(goOn).toBeVisible();
  await page.mouse.move(1, 1);
  return goOn;
}

test("agents.run.failed", async ({ page }) => {
  const goOn = await failedRun(page);
  await saveFrame(page, "agents.run.failed", { W6: goOn });
});

test("agents.run.resume", async ({ page }) => {
  const goOn = await failedRun(page);
  await goOn.click();
  const confirm = page.getByRole("dialog");
  await expect(confirm.getByTestId("resume-what")).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await saveFrame(page, "agents.run.resume", { W6: confirm.getByTestId("resume-what") });
});
