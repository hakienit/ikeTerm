import { expect, test, type Page } from "@playwright/test";
import { t } from "./design-frame";
import { callsTo, installTauri, type Fake } from "./mock";

// IKE-395: a word of the host that no table of this Desktop has (a state, a run's outcome, a gate's kind) must not take the window
// down or hide an item, and the item says "không đọc được" where the word would be, never the raw word. Both languages, because `translate` treats a missing key differently in each.

const NOW = "2026-12-24T09:00:00Z";
const ODD = "paused_by_test";

const UNREAD = "không đọc được";

type World = { run?: string; stage?: string; step?: string; task?: string; plan?: string; planStep?: string; outcome?: string; gate?: string };

function world(o: World) {
  const step = (id: string, role: string, state: string) => ({ id, role, state });
  const run = (id: string, state: string, stages: unknown[]) => ({
    id,
    workflowId: "wf",
    name: `Release ${id}`,
    taskId: "tk-root",
    state,
    ticket: "",
    createdAt: NOW,
    decidedBy: "desktop",
    trace: {},
    stages,
  });
  const stage = (id: string, state: string, steps: unknown[]) => ({ id, name: id, state, round: 0, manual: false, steps });
  const task = (id: string, observed: string) => ({
    id,
    title: `Title ${id}`,
    prompt: "",
    cwd: "/r/app",
    repo: null,
    desired: "active",
    observed,
    createdAt: NOW,
    updatedAt: NOW,
    legacy: null,
  });
  const planStep = (key: string, state: string) => ({ key, title: `Step ${key}`, prompt: "p", dependsOn: [], gate: false, state });
  const plan = (id: string, state: string, steps: unknown[]) => ({ id, taskId: "tk-1", state, execution: null, createdAt: NOW, steps });
  return {
    hostWorkflows: true,
    wfWorkflows: [],
    wfGates: o.gate ? [{ id: "gt-1", taskId: "tk-1", kind: o.gate, state: "pending", execution: null, createdAt: NOW, decidedAt: null, decidedBy: null }] : [],
    executions: {
      "local/tk-1": [{ id: "e1", taskId: "tk-1", attempt: 1, state: "succeeded", observed: "exited", mode: "headless", outcome: o.outcome ?? "succeeded" }],
    },
    wfRuns: [
      run("wr-1", o.run ?? "running", [
        stage("build", o.stage ?? "running", [step("st-a", "alpha", o.step ?? "running"), step("st-b", "beta", "succeeded")]),
        stage("review", "pending", [step("st-c", "gamma", "pending")]),
      ]),
      run("wr-2", "done", [stage("build", "succeeded", [])]),
    ],
    hostTasks: [task("tk-1", o.task ?? "succeeded"), task("tk-2", "succeeded")],
    plans: {
      local: [
        plan("pl-1", o.plan ?? "running", [planStep("s1", o.planStep ?? "running"), planStep("s2", "succeeded")]),
        plan("pl-2", "done", [planStep("s3", "succeeded")]),
      ],
    },
  };
}

type Lang = "vi" | "en";

type Tab = "Quy trình" | "Task" | "Trang chủ";

async function open(page: Page, lang: Lang, tab: Tab, o: World) {
  const w = lang === "vi" ? (s: string) => s : (s: string) => t(s);
  await installTauri(page, world(o) as unknown as Fake);
  await page.addInitScript((l) => localStorage.setItem("iketerm.lang", l), lang);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: w("Chế độ xem") })
    .getByRole("button", { name: tab === "Trang chủ" ? w(tab) : "Agents" })
    .click();
  if (tab === "Trang chủ") return;
  await page
    .getByRole("group", { name: w("Cách xem"), exact: true })
    .getByRole("button", { name: w(tab), exact: true })
    .click();
}

const crash = (page: Page) => page.getByRole("heading", { name: /gặp lỗi khi vẽ màn hình|hit an error drawing the screen/ });

/** The app still draws: no error screen. The error screen has no stack, so the failure message is what the boundary logged. */
async function drawn(page: Page, errors: string[], first: string) {
  await expect(page.getByTestId(first).or(crash(page)).first()).toBeVisible();
  expect(await crash(page).count(), errors.join("\n").slice(0, 3000)).toBe(0);
}

const cases: {
  what: string;
  tab: Tab;
  o: World;
  /** The list item to click first; Home has none. */
  click?: string;
  /** What must still be there, the item with the unknown word included. */
  kept: string[];
  /** The element that says the word. */
  says: (page: Page) => ReturnType<Page["locator"]>;
  /** The whole text of that element, from the words for "cannot be read". Default: those words alone. */
  text?: (word: string) => RegExp;
}[] = [
  {
    what: "a workflow step",
    tab: "Quy trình",
    o: { step: ODD },
    click: "run-wr-1",
    kept: ["run-wr-1", "run-wr-2", "run-stage-build", "run-stage-review"],
    says: (p) => p.getByTestId("run-stage-build").locator("span.flex-1.text-muted-foreground").first(),
  },
  {
    what: "a workflow stage",
    tab: "Quy trình",
    o: { stage: ODD },
    click: "run-wr-1",
    kept: ["run-wr-1", "run-wr-2", "run-stage-build", "run-stage-review"],
    says: (p) => p.getByTestId("run-stage-build").locator('[data-slot="badge"]').first(),
  },
  {
    what: "a workflow run",
    tab: "Quy trình",
    o: { run: ODD },
    click: "run-wr-1",
    kept: ["run-wr-1", "run-wr-2", "run-stage-build", "run-stage-review"],
    says: (p) => p.getByTestId("run-wr-1").locator('[data-slot="badge"]').first(),
  },
  {
    what: "a Task",
    tab: "Task",
    o: { task: ODD },
    click: "task-tk-1",
    kept: ["task-tk-1", "task-tk-2", "plan-pl-1", "plan-pl-2"],
    says: (p) => p.getByTestId("task-tk-1").locator('[data-slot="badge"]').first(),
  },
  {
    what: "a Plan",
    tab: "Task",
    o: { plan: ODD },
    click: "task-tk-1",
    kept: ["task-tk-1", "task-tk-2", "plan-pl-1", "plan-pl-2"],
    says: (p) => p.getByTestId("plan-pl-1").locator('[data-slot="badge"]').first(),
  },
  {
    what: "a Plan step",
    tab: "Task",
    o: { planStep: ODD },
    click: "task-tk-1",
    kept: ["task-tk-1", "plan-pl-1", "plan-step-s1", "plan-step-s2", "plan-pl-2"],
    says: (p) => p.locator('[data-testid="plan-step-s1"] > span.text-muted-foreground').last(),
  },
  {
    what: "the outcome of a run of a Task",
    tab: "Task",
    o: { outcome: ODD },
    click: "task-tk-1",
    kept: ["task-tk-1", "task-exec-1", "plan-pl-1"],
    says: (p) => p.getByTestId("task-exec-1").locator("span.font-semibold").first(),
    text: (word) => new RegExp(` · ${word}$`),
  },
  {
    what: "the kind of a gate in Agents",
    tab: "Task",
    o: { gate: ODD },
    click: "task-tk-1",
    kept: ["task-tk-1", "task-tk-2", "host-gate-gt-1"],
    says: (p) => p.getByTestId("host-gate-gt-1").locator("span").first(),
    text: (word) => new RegExp(`^${word}: Title tk-1$`, "i"),
  },
  {
    what: "the kind of a gate on Home",
    tab: "Trang chủ",
    o: { gate: ODD },
    kept: ["home", "home-row-gate-local-gt-1"],
    says: (p) => p.getByTestId("home-row-gate-local-gt-1"),
    text: (word) => new RegExp(word, "i"),
  },
];

for (const lang of ["vi", "en"] as const) {
  for (const c of cases) {
    test(`${c.what} with a word no table has is drawn and says it cannot be read (${lang}) (IKE-395)`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
      await open(page, lang, c.tab, c.o);
      if (c.click) {
        await drawn(page, errors, c.click);
        await page.getByTestId(c.click).click();
      }
      await drawn(page, errors, c.kept[c.kept.length - 1]);
      for (const id of c.kept) await expect(page.getByTestId(id), id).toBeVisible();
      const word = lang === "vi" ? UNREAD : t(UNREAD);
      await expect(c.says(page)).toHaveText(c.text?.(word) ?? word);
      await expect(c.says(page)).not.toContainText(ODD);
    });
  }
}
