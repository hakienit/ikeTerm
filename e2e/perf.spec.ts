import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake } from "./mock";

// Load measurement, not a test of behaviour: run with PERF=1 npx playwright test perf.
// Many busy Claude tabs, each with subagents that start and finish while the app polls.
test.skip(!process.env.PERF, "set PERF=1 to measure");
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.describe.configure({ timeout: 300_000 });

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

/** Long tasks (main thread blocked over 50 ms) seen while `run` goes, and when they started (s from the start). */
async function longTasks(page: Page, run: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as any;
    w.__obs?.disconnect(); // one observer at a time, or every task is counted once per earlier phase
    const t0 = performance.now();
    w.__long = [];
    w.__obs = new PerformanceObserver((l) => w.__long.push(...l.getEntries().map((e) => [e.duration, (e.startTime - t0) / 1000])));
    w.__obs.observe({ type: "longtask", buffered: false });
  });
  await run();
  const long = (await page.evaluate(() => (window as any).__long)) as [number, number][];
  return {
    count: long.length,
    totalMs: Math.round(long.reduce((a, [d]) => a + d, 0)),
    maxMs: Math.round(Math.max(0, ...long.map(([d]) => d))),
    ...(process.env.WHEN ? { atS: long.map(([, at]) => Math.round(at * 10) / 10) } : {}),
  };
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
  // Back to the terminal: the Office stays mounted behind it, so music keeps playing.
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Terminal" }).click();
  await page.waitForTimeout(3000);
  const terminalAfterOffice = await longTasks(page, churn);
  if (process.env.TRACE) {
    // Main-thread time by trace event (style, layout, paint, script) over two rounds.
    const browser = page.context().browser()!;
    await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
    for (let r = 20; r < 22; r++) {
      await setFake(page, { activity: activity(r) } as any);
      await page.waitForTimeout(5500);
    }
    const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents as any[];
    const main = events.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain");
    const sum = new Map<string, [number, number]>();
    for (const e of events)
      if (e.ph === "X" && e.dur && e.tid === main?.tid && e.pid === main?.pid) {
        const [t, n] = sum.get(e.name) ?? [0, 0];
        sum.set(e.name, [t + e.dur / 1000, n + 1]);
      }
    console.log(
      [...sum]
        .sort((a, b) => b[1][0] - a[1][0])
        .slice(0, 15)
        .map(([k, [t, n]]) => `${Math.round(t)}ms x${n} ${k}`)
        .join("\n"),
    );
  }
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
  } // Busy Claude tabs redraw their screen many times a second. Each tab gets a full-screen frame every 100 ms, with all
  // panes on screen (grid view), the way several busy agents are watched side by side.
  const ids = (await callsTo(page, "pty_spawn")).slice(1).map((c) => c.args.id as string);
  await page.getByRole("button", { name: "Xem các tab cạnh nhau" }).click();
  await page.waitForTimeout(2000);
  const stream = (ms: number) =>
    page.evaluate(
      ([ids, ms]) =>
        new Promise<void>((done) => {
          let n = 0;
          const h = setInterval(() => {
            n++;
            const rows = [...Array(40)]
              .map((_, r) => `\x1b[${r + 1};1H\x1b[2K\x1b[3${r % 7}m${"working on step " + n + " ".repeat(r % 9)}\x1b[0m ${"·".repeat(60)}`)
              .join("");
            for (const id of ids) (window as any).__fake.emit(`pty-data:${id}`, rows);
          }, 100);
          setTimeout(() => (clearInterval(h), done()), ms);
        }),
      [ids, ms] as const,
    );
  const gridStream = await longTasks(page, () => stream(15_000));
  console.log(JSON.stringify({ terminal, officeStill, office, terminalAfterOffice, gridStream }));
});
