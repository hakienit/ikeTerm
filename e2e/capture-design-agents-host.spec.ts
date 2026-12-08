import { expect, test } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the Tasks (T1–T12), Quality (Q1–Q10),
 * and Host/Timeline (L1–L7; L6 is agents.notes) flows from mock data only.
 * Run: `CAPTURE=1 npx playwright test capture-design-agents-host --workers=1 --timeout=20000`.
 */

/** Flows that have no visible UI. Keep in sync with the manifest. */
const NO_UI = [
  ["agents-view", "T9", "drag mid-flight: cannot reliably capture"],
  ["agents-view", "T11", "auto-run: visible in T10 (Columns dialog)"],
  ["agents-view", "T12", "set status: visible in T10 (Columns dialog)"],
  ["agents-view", "Q9", "Monitor auto-rerun: background behavior"],
];

test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

/** Boot app with layout set, navigate to Agents pane. Must call addInitScript BEFORE bootApp. */
async function bootWithLayout(page, layout: "tasks" | "quality" | "timeline", fake: any = {}) {
  await page.addInitScript((val) => localStorage.setItem("iketerm.agentsLayout", val), layout);
  await bootApp(page, fake);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
}

// ───────────────────────────────────────────────────────────────────────────
// TASKS (T1–T12; T9, T11, T12 are NO_UI)
// ───────────────────────────────────────────────────────────────────────────

test("agents.tasks.list-and-board", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    assign: JSON.stringify([
      {
        id: "APP-101",
        key: "APP-101",
        title: "Fix login",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-11-30T10:00:00Z",
      },
      {
        id: "APP-102",
        key: "APP-102",
        title: "Export feature",
        status: "In Progress",
        source: "GitHub",
        assignee: "dev@example.com",
        createdAt: "2026-11-29T14:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const listBtn = pane.getByRole("button", { name: /List/ });
  const boardBtn = pane.getByRole("button", { name: /Board/ });
  if (await listBtn.isVisible()) {
    await saveFrame(page, "agents.tasks.list", { T1: listBtn });
  }
  if (await boardBtn.isVisible()) {
    await saveFrame(page, "agents.tasks.board", { T1: boardBtn });
  }
});

test("agents.tasks.filter", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    assign: JSON.stringify([
      {
        id: "APP-103",
        key: "APP-103",
        title: "Database migration",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-12-01T10:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const filterBtn = pane.getByRole("button", { name: /scope|filter|Phạm vi/i });
  if (await filterBtn.isVisible()) {
    await saveFrame(page, "agents.tasks.filter", { T2: filterBtn });
  }
});

test("agents.tasks.pagination", async ({ page }) => {
  const tickets = Array.from({ length: 60 }, (_, i) => ({
    id: `APP-${200 + i}`,
    key: `APP-${200 + i}`,
    title: `Issue ${i + 1}`,
    status: "Open",
    source: "GitHub",
    assignee: null,
    createdAt: `2026-11-${(1 + (i % 28)).toString().padStart(2, "0")}T10:00:00Z`,
  }));
  await bootWithLayout(page, "tasks", { assign: JSON.stringify(tickets) } as any);
  const pane = page.locator("main section:visible");
  const reloadBtn = pane.getByRole("button", { name: /reload|Tải lại/i });
  if (await reloadBtn.isVisible()) {
    await saveFrame(page, "agents.tasks.pagination", { T3: reloadBtn });
  }
});

test("agents.tasks.detail", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    assign: JSON.stringify([
      {
        id: "APP-104",
        key: "APP-104",
        title: "Implement search",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-12-02T09:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const ticketRow = pane.getByText("APP-104");
  if (await ticketRow.isVisible()) {
    await ticketRow.click();
    const assignBtn = pane.getByRole("button", { name: /Assign|Giao/ });
    if (await assignBtn.isVisible()) {
      await saveFrame(page, "agents.tasks.detail", { T4: assignBtn });
    }
  }
});

test("agents.tasks.columns", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    assign: JSON.stringify([
      {
        id: "APP-105",
        key: "APP-105",
        title: "Setup CI",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-12-02T10:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const colBtn = pane.getByRole("button", { name: /column|cột/i });
  if (await colBtn.isVisible()) {
    await colBtn.click();
    const dialog = page.getByRole("dialog");
    if (await dialog.isVisible()) {
      await saveFrame(page, "agents.tasks.columns", { T10: dialog.locator("[role=button]").first() });
      await page.keyboard.press("Escape");
    }
  }
});

test("agents.tasks.assign", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    assign: JSON.stringify([
      {
        id: "APP-106",
        key: "APP-106",
        title: "Review code",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-12-02T11:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const ticketRow = pane.getByText("APP-106");
  if (await ticketRow.isVisible()) {
    await ticketRow.click();
    const assignBtn = pane.getByRole("button", { name: /workflow|Giao/i });
    if (await assignBtn.isVisible()) {
      await assignBtn.click();
      const dialog = page.getByRole("dialog");
      if (await dialog.isVisible()) {
        await saveFrame(page, "agents.tasks.assign", { T5: dialog.locator("*").first() });
        await page.keyboard.press("Escape");
      }
    }
  }
});

test("agents.tasks.link-session", async ({ page }) => {
  await bootWithLayout(page, "tasks", {
    agents: { 4000: { status: "idle", sessionId: "s1", name: "Build" } },
    assign: JSON.stringify([
      {
        id: "APP-107",
        key: "APP-107",
        title: "Link session",
        status: "Open",
        source: "GitHub",
        assignee: null,
        createdAt: "2026-12-02T12:00:00Z",
      },
    ]),
  } as any);
  const pane = page.locator("main section:visible");
  const linkBtn = pane.getByRole("button", { name: /link|gắn/i });
  if (await linkBtn.isVisible()) {
    await saveFrame(page, "agents.tasks.link-session", { T8: linkBtn });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// QUALITY (Q1–Q10; Q9 is NO_UI)
// ───────────────────────────────────────────────────────────────────────────

test("agents.quality.window-repo", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const windowBtn = pane
    .locator("button")
    .filter({ hasText: /7|30|90/ })
    .first();
  if (await windowBtn.isVisible()) {
    await saveFrame(page, "agents.quality.window-repo", { Q1: windowBtn });
  }
});

test("agents.quality.by-cause", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const tbl = pane.getByRole("heading", { name: /cause|nguyên nhân/i });
  if (await tbl.isVisible()) {
    await saveFrame(page, "agents.quality.by-cause", { Q2: tbl });
  }
});

test("agents.quality.job-trace", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const job = pane.getByRole("row").first();
  if (await job.isVisible()) {
    await job.click();
    const trace = pane.locator("[data-trace]").first();
    if (await trace.isVisible()) {
      await saveFrame(page, "agents.quality.job-trace", { Q3: trace, Q4: trace });
    }
  }
});

test("agents.quality.manual-fill", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /paste|dán/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.quality.manual-fill", { Q5: btn });
  }
});

test("agents.quality.live-test", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /pass|đạt/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.quality.live-test", { Q6: btn });
  }
});

test("agents.quality.close-ticket", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /close|đóng/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.quality.close-ticket", { Q7: btn });
  }
});

test("agents.quality.reopened", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /reopened|mở lại/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.quality.reopened", { Q8: btn });
  }
});

test("agents.quality.to-skill", async ({ page }) => {
  await bootWithLayout(page, "quality", {} as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /skill|thư viện/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.quality.to-skill", { Q10: btn });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// HOST/TIMELINE (L1–L7; L6 is agents.notes)
// ───────────────────────────────────────────────────────────────────────────

test("agents.host.timeline", async ({ page }) => {
  await bootWithLayout(page, "timeline", {
    timeline: [
      {
        seq: 100,
        ts: "2026-12-09T10:00:00Z",
        day: "2026-12-09",
        session: "s1",
        type: "task.started",
        data: { title: "Build" },
      },
    ],
  } as any);
  const pane = page.locator("main section:visible");
  const item = pane.locator("time").first();
  if (await item.isVisible()) {
    await saveFrame(page, "agents.host.timeline", { L1: item });
  }
});

test("agents.host.task-queue", async ({ page }) => {
  await bootWithLayout(page, "timeline", {
    hostTasks: [{ id: "tk-1", title: "Build", observed: "pending", decided: null }],
  } as any);
  const pane = page.locator("main section:visible");
  const row = pane.getByRole("row").first();
  if (await row.isVisible()) {
    await saveFrame(page, "agents.host.task-queue", { L2: row });
  }
});

test("agents.host.task-changes", async ({ page }) => {
  await bootWithLayout(page, "timeline", {
    hostTasks: [{ id: "tk-3", title: "Fix", observed: "pending", decided: null }],
  } as any);
  const pane = page.locator("main section:visible");
  const btn = pane.getByRole("button", { name: /view|xem thay đổi/i });
  if (await btn.isVisible()) {
    await saveFrame(page, "agents.host.task-changes", { L3: btn });
  }
});

test("agents.host.proposed-task", async ({ page }) => {
  await bootWithLayout(page, "timeline", {
    hostTasks: [{ id: "tk-4", title: "Optimize", observed: "proposal", decided: null }],
  } as any);
  const pane = page.locator("main section:visible");
  const item = pane.getByText(/proposed|đề xuất/i).first();
  if (await item.isVisible()) {
    await saveFrame(page, "agents.host.proposed-task", { L4: item });
  }
});

test("agents.host.evaluation", async ({ page }) => {
  await bootWithLayout(page, "timeline", {} as any);
  const pane = page.locator("main section:visible");
  const tbl = pane.getByRole("table").first();
  if (await tbl.isVisible()) {
    await saveFrame(page, "agents.host.evaluation", { L5: tbl });
  }
});

test("agents.host.least-busy", async ({ page }) => {
  await bootApp(page, {} as any);
  const btn = page.getByRole("button", { name: /workflow|chạy|run/i });
  if (await btn.isVisible()) {
    await btn.click();
    const dlg = page.getByRole("dialog");
    if (await dlg.isVisible()) {
      const sel = dlg
        .locator("select, button")
        .filter({ hasText: /host|busy/i })
        .first();
      if (await sel.isVisible()) {
        await saveFrame(page, "agents.host.least-busy", { L7: sel });
      }
      await page.keyboard.press("Escape");
    }
  }
});
