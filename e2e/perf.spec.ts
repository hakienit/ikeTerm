import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake } from "./mock";

// Load measurement, not a test of behaviour: run with PERF=1 npx playwright test perf.
// Many busy Claude tabs, each with subagents that start and finish while the app polls.
test.skip(!process.env.PERF, "set PERF=1 to measure");
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.describe.configure({ timeout: 180_000 });

const TABS = 8,
  SUBS = 4;

function activity(round: number) {
  return Object.fromEntries(
    [...Array(TABS)].map((_, i) => [
      `s${i}`,
      {
        // Each round one subagent per tab finishes and a new one starts, as in a real fan-out.
        subagents: [...Array(SUBS)].map((_, k) => ({
          id: `sub-${i}-${round + k}`,
          agentType: "general-purpose",
          description: `task ${round + k}`,
          background: false,
          finished: k === 0,
          lastActivity: Date.now(),
        })),
        tasks: [{ id: `t-${i}-${round}`, running: true, lastActivity: Date.now(), tail: "npm test" }],
      },
    ]),
  );
}

/** Long tasks (main thread blocked over 50 ms) seen while `run` goes. */
async function longTasks(page: Page, run: () => Promise<void>) {
  await page.evaluate(() => {
    (window as any).__long = [];
    new PerformanceObserver((l) => (window as any).__long.push(...l.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: false });
  });
  await run();
  const long = (await page.evaluate(() => (window as any).__long)) as number[];
  return { count: long.length, totalMs: Math.round(long.reduce((a, b) => a + b, 0)), maxMs: Math.round(Math.max(0, ...long)) };
}

test("load: many busy tabs with changing subagents", async ({ page }) => {
  const agents = Object.fromEntries([...Array(TABS)].map((_, i) => [4000 + i, { status: "busy", sessionId: `s${i}`, name: null }]));
  await installTauri(page, { agents, activity: activity(0) } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  for (let i = 0; i < TABS; i++) {
    await page.keyboard.press("Meta+t");
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBe(TABS + 1);
  const churn = async () => {
    for (let r = 1; r <= 6; r++) {
      await setFake(page, { activity: activity(r) } as any);
      await page.waitForTimeout(5500); // the activity poll runs every 5 s
    }
  };
  const terminal = await longTasks(page, churn);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForTimeout(8000);
  const officeStill = await longTasks(page, () => page.waitForTimeout(33_000));
  const office = await longTasks(page, churn);
  console.log(JSON.stringify({ terminal, officeStill, office }));
  if (process.env.PROFILE) {
    // Where the time goes during two rounds: total time per function (self plus callees, by sampled stacks).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
    await cdp.send("Profiler.start");
    for (let r = 10; r < 12; r++) {
      await setFake(page, { activity: activity(r) } as any);
      await page.waitForTimeout(5500);
    }
    const { profile } = (await cdp.send("Profiler.stop")) as any;
    const byId = new Map(profile.nodes.map((n: any) => [n.id, n]));
    const parent = new Map<number, number>();
    for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const total = new Map<string, number>();
    const dt = profile.timeDeltas as number[];
    profile.samples.forEach((id: number, i: number) => {
      const seen = new Set<string>();
      for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
        const f = (byId.get(cur) as any).callFrame;
        const key = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
        if (!seen.has(key)) (total.set(key, (total.get(key) ?? 0) + (dt[i] ?? 0) / 1000), seen.add(key));
      }
    });
    console.log(
      [...total]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 40)
        .map(([k, v]) => `${Math.round(v)}ms ${k}`)
        .join("\n"),
    );
  }
});
