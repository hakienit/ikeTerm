import { expect, type Page } from "@playwright/test";
import { newJob } from "../src/lib/jobs";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { bootApp, t } from "./design-frame";
import { callsTo, emit, setFake, type Fake } from "./mock";

/**
 * The Agents module's frames share one scene (docs/design/manifest.js): four Claude tabs (waiting, busy, shell, idle), a background
 * session, a Workflow run, a GitHub issue list. Mock data only, in English. Used by capture-design-agents-*.spec.ts.
 */
export const R = "\x1b[0m";
export const dim = (s: string) => `\x1b[2m${s}${R}`;
export const green = (s: string) => `\x1b[32m${s}${R}`;
export const bold = (s: string) => `\x1b[1m${s}${R}`;

export const FEATURE = SEED_WORKFLOWS.find((w) => w.id === "feature-delivery")!;

export const wfAgent = (agentType: string, description: string, phase: string, state: string, lastTool: string | null = null) => ({
  id: `${agentType}-${phase}`,
  agentType,
  label: description,
  phase,
  state,
  model: "claude-sonnet-5-5",
  tokens: 18_400,
  toolCalls: 12,
  durationMs: 94_000,
  lastTool,
  prompt: null,
  result: null,
});

// a job of ikeTerm's own workflow whose gate the user rejected and that is not closed: the dot on Quality
export const FAILED_JOB = {
  ...newJob({
    id: "f1",
    workflow: FEATURE,
    roles: SEED_ROLES,
    agents: {},
    repo: "/r/app",
    cwd: "/r/app",
    task: "Add CSV export",
    ticket: "TB-214",
    at: Date.now() - 3_600_000,
  }),
  incidents: [{ kind: "rejected", at: Date.now() }],
};

export const NAMES = { wait: "Deliver ticket DEMO-412", busy: "Fix date filter", shell: "Run cargo clippy", idle: "Tidy sidebar CSS", bg: "Nightly audit" };

export const FAKE: Fake = {
  jobs: JSON.stringify([FAILED_JOB]),
  agents: {
    4000: { status: "waiting", waitingFor: "Permission to run pnpm test:e2e", sessionId: "a", name: NAMES.wait },
    4001: { status: "busy", sessionId: "b", name: NAMES.busy },
    4002: { status: "shell", sessionId: "c", name: NAMES.shell },
    4003: { status: "idle", sessionId: "d", name: NAMES.idle },
  },
  worktreeStatus: { "/r/app": { changed: 3, ahead: 1, behind: 0 } },
  background: [{ sessionId: "bg1", id: "75d84dc0", pid: null, cwd: "/r/app", name: NAMES.bg, status: "busy" }],
  exec: {
    "git remote get-url": "git@github.com:o/r.git",
    "issue list": [
      { number: 12, title: "Crash when loading a large file", url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [{ name: "bug" }] },
      { number: 13, title: "Date filter is off by a time zone", url: "https://github.com/o/r/issues/13", state: "OPEN", labels: [{ name: "bug" }] },
      { number: 14, title: "Add CSV export for reports", url: "https://github.com/o/r/issues/14", state: "OPEN", labels: [{ name: "feature" }] },
    ],
    "issue view 12": {
      number: 12,
      title: "Crash when loading a large file",
      url: "https://github.com/o/r/issues/12",
      body: "Steps: upload a 2 GB file.\n\nExpected: progress bar, no crash.",
    },
  },
};
export const ISSUE = "Crash when loading a large file";

export const DATA = {
  digest: {
    b: {
      model: "claude-opus-5-5",
      messages: [
        { role: "user", text: "The date filter is off by one day in UTC+7, please fix it" },
        { role: "tool", text: "Read(src/lib/dateFilter.ts)" },
        { role: "tool", text: "Bash(npm test -- dateFilter)" },
        { role: "agent", text: 'Cause: `new Date("2026-11-27")` reads the date as UTC. Now it parses in local time, with a test for UTC+7.' },
      ],
      runs: [
        {
          id: "u1",
          prompt: "The date filter is off by one day in UTC+7, please fix it",
          started: "2026-11-27T09:00:00Z",
          last: "2026-11-27T09:06:00Z",
          outputTokens: 4200,
          inputTokens: 21000,
          tools: 9,
          agentCalls: ["toolu_1"],
        },
      ],
    },
  },
  activity: {
    a: {
      subagents: [],
      tasks: [],
      workflows: [
        {
          id: "wf_1",
          name: "ticket-delivery",
          status: "running",
          summary: "DEMO-412",
          phases: ["Spec", "Build", "Verify", "Retro"],
          agents: [
            wfAgent("product", "read the ticket, write acceptance", "Spec", "done"),
            wfAgent("engineering", "upload in chunks", "Build", "done"),
            wfAgent("review", "review the diff", "Build", "done"),
            wfAgent("qa", "run the upload e2e", "Verify", "running", "Bash(pnpm test:e2e)"),
          ],
          updated: null,
        },
      ],
    },
    b: {
      subagents: [
        {
          id: "s1",
          agentType: "Explore",
          description: "Find where dates are parsed",
          background: false,
          finished: true,
          lastActivity: null,
          toolUseId: "toolu_1",
        },
      ],
      tasks: [],
    },
  },
};

export const views = (page: Page) => page.getByRole("group", { name: t("Cách xem"), exact: true });
export const column = (page: Page, vi: string) => page.locator("main").getByRole("region", { name: t(vi), exact: true });
export const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
export const flowBtn = (page: Page) => page.getByRole("button", { name: new RegExp(`^${t("Xem flow của {title}", { title: "" })}`) });
export const view = (page: Page, vi: string) => views(page).getByRole("button", { name: new RegExp(`^${t(vi)}`) });

/** Opens the Agents view on the board. */
export async function agents(page: Page) {
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await view(page, "Board").click();
  await expect(page.locator("main").getByTestId("agent-card").first()).toBeVisible({ timeout: 8000 });
}

/** The app with four Claude tabs and the sample screens in each; `extra` changes the fake Rust side, `data` the digests and activity. */
export async function scene(page: Page, extra: Fake = {}, data: object = {}) {
  await bootApp(page, { ...FAKE, ...extra });
  await setFake(page, { ...DATA, ...data } as any);
  const spawned = async () => (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).length;
  for (let i = 0; i < 4; i++) {
    // a key or a click that lands before the app is ready is lost: the tab is asked for again until it has spawned (never more than 4 tabs)
    await expect(async () => {
      if ((await spawned()) > i) return;
      await page.keyboard.press("Meta+t");
      await page.getByRole("option", { name: "Claude" }).first().click({ force: true, timeout: 3000 });
      await expect.poll(spawned, { timeout: 4000 }).toBeGreaterThan(i);
    }).toPass({ timeout: 20000 });
  }
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).length, { timeout: 15000 }).toBe(4);
  const ids = (await callsTo(page, "pty_spawn")).filter((c) => c.args.command.length > 0).map((c) => c.args.id as string);
  const say = (i: number, lines: string[]) => emit(page, `pty-data:${ids[i]}`, lines.join("\r\n") + "\r\n");
  await say(0, [
    `${bold("●")} Bash(pnpm test:e2e upload.spec.ts)`,
    "Bash command",
    "  pnpm test:e2e upload.spec.ts",
    "  Run the upload e2e tests",
    "Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. Yes, and don’t ask again for: pnpm test:e2e *",
    "   3. No",
    "",
    "Esc to cancel",
  ]);
  await say(1, [`${bold("●")} Update(src/lib/dateFilter.ts)`, `  ${dim("⎿")} Updated 1 file, +6 −2`, `${bold("●")} Bash(npm test -- dateFilter)`]);
  await say(2, [`${bold("●")} Bash(cargo clippy --all-targets)`, `  ${dim("⎿")} Running in the background`, dim("  Checking ike-term v0.9.0")]);
  await say(3, [`${green("✓")} Sidebar tidied, 2 files changed`, "", dim("> ")]);
}

// ikeTerm job on the "Deliver ticket DEMO-412" tab (session a), its stage runs read from that session
export const JOB = {
  ...newJob({
    id: "a1b2c3",
    workflow: FEATURE,
    roles: SEED_ROLES,
    agents: {},
    repo: "/r/app",
    cwd: "/r/app",
    task: "Add CSV export",
    ticket: "TB-214",
    at: Date.now() - 3_600_000,
  }),
};
export const stage = (n: number, status: string, extra: object = {}) => ({
  id: `wf_${n}`,
  name: `ike-a1b2c3-${n}`,
  status: "completed",
  summary: "",
  phases: [],
  agents: [],
  updated: Date.now() - 60_000 + n,
  result: { ikeJob: "a1b2c3", ikeStage: FEATURE.stages[n - 1].id, status, results: [], ...extra },
});

/** The scene with only the job's tab waiting on it: the other tabs keep their own state. */
export async function jobScene(page: Page, runs: object[], jobOver: object = {}) {
  await scene(page, { jobs: JSON.stringify([{ ...JOB, ...jobOver }]) }, { activity: { ...DATA.activity, a: { subagents: [], tasks: [], workflows: runs } } });
  await agents(page);
  const c = card(page, NAMES.wait);
  await expect(c).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(3500); // the activity poll
  await page.mouse.move(1, 1);
  return c;
}

/** A CI monitor that feeds "Fix date filter", with one event held for the user. */
export function ciMonitor() {
  const at = Date.now() - 60_000;
  const monitor = {
    id: "m1",
    name: "CI develop",
    repo: "/r/app",
    kind: "ci",
    tool: "gitlab",
    params: { events: "failed" },
    everySec: 86400,
    on: true,
    target: { sessionId: "b", name: NAMES.busy },
    deliver: "inbox",
    whenClosed: "hold",
    template: "{{events}}",
  };
  return JSON.stringify({
    monitors: [monitor],
    snapshots: { m1: {} },
    lastRun: { m1: Date.now() },
    errors: {},
    events: [{ id: "e1", monitorId: "m1", at, text: "Pipeline 12 failed", status: "held" }],
    inbox: [{ id: "i1", monitorId: "m1", at, lines: [{ text: "Pipeline 12 failed" }], prompt: "CI failed: pipeline 12" }],
  });
}

const DAY = 86_400_000;
/** A month of ikeTerm jobs: three closed (one failed its live test) and one open, its stages waiting for the live test and the close. */
export const monthOfJobs = () => {
  const job = (id: string, over: object = {}) => ({ ...JOB, id, createdAt: Date.now() - 5 * DAY, ...over });
  const manual = FEATURE.stages.filter((s) => s.mode === "manual").map((s) => s.id);
  return [
    job("c1", { closed: true, closedAt: Date.now() - 3 * DAY }),
    job("c2", { closed: true, closedAt: Date.now() - 2 * DAY }),
    job("c3", {
      closed: true,
      closedAt: Date.now() - DAY,
      task: "Fix date filter",
      ticket: "TB-210",
      incidents: [{ kind: "live-failed", at: Date.now() - DAY }],
    }),
    job("o1", { task: "Add CSV export", ticket: "TB-214", manualDone: manual }),
  ];
};
