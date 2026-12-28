import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

/**
 * Not a test: it writes the screenshots in `docs/assets/framework/` that `docs/framework.html` shows.
 * Real React app, fake Rust side (`mock.ts`). Run: `CAPTURE=1 npx playwright test capture-framework`.
 * The same shot runs on an older checkout for the "before" image: SUF=-before OUT=<this repo>/docs/assets/framework.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/assets/framework");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1.5 });
const OUT = process.env.OUT ?? "docs/assets/framework";
const SUF = process.env.SUF ?? "";

const workflowItem = (name: string) => ({
  kind: "workflow",
  name,
  description: "After approval. Args: { ticket }",
  whenToUse: null,
  phases: [],
  path: `/r/app/.claude/workflows/${name}.js`,
});
const agentItem = (name: string) => ({
  kind: "agent",
  name,
  description: "Checks the build against the acceptance criteria",
  whenToUse: null,
  phases: [],
  path: `/r/app/.claude/agents/${name}.md`,
});
const LIBRARY = { "/r/app": { items: [workflowItem("feature"), agentItem("qa-engineer"), agentItem("code-reviewer")], orchestration: null } };

async function settings(page: Page, library: object = LIBRARY, extra: object = {}) {
  await installTauri(page, { library, ...extra } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Cài đặt" }).click();
}

/** Red boxes around what a flow changed; a target the older code does not draw is skipped. */
async function mark(page: Page, ...targets: ReturnType<Page["locator"]>[]) {
  for (const t of targets) {
    if (!(await t.count())) continue;
    const b = (await t.first().boundingBox())!;
    await page.evaluate((b) => {
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "fixed",
        left: `${b.x - 5}px`,
        top: `${b.y - 5}px`,
        width: `${b.width + 10}px`,
        height: `${b.height + 10}px`,
        border: "3px solid #ef4444",
        borderRadius: "10px",
        zIndex: "99999",
        pointerEvents: "none",
      });
      document.body.append(d);
    }, b);
  }
}

test("a1 framework section", async ({ page }) => {
  await settings(page);
  const nav = page.getByRole("navigation", { name: "Mục cài đặt" });
  const fw = nav.getByRole("button", { name: "Framework" });
  if (await fw.count()) await fw.click();
  else {
    // before: ikeTerm's workflows were edited inside the agent library, under Phạm vi ikeTerm › Workflows
    await nav.getByRole("button", { name: "Thư viện agent" }).click();
    await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "ikeTerm" }).click();
  }
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(
    page,
    fw,
    nav.getByRole("button", { name: "Thư viện agent" }).filter({ visible: true }),
    page.getByRole("group", { name: "Phần của Framework" }),
    page.getByRole("group", { name: "Phạm vi" }),
  );
  await page.screenshot({ path: `${OUT}/01-a1-section${SUF}.png` });
});

test("a1 library links to framework", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page
    .getByRole("group", { name: "Loại" })
    .getByRole("button", { name: /^Agents/ })
    .click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("button", { name: /^Mở Framework/ }).locator(".."), page.getByRole("region", { name: "Ghép role với agent của repo" }));
  await page.screenshot({ path: `${OUT}/02-a1-library${SUF}.png` });
});

test("a2 empty cells", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "ikeTerm" }).click();
  await page.getByRole("group", { name: "Loại" }).getByRole("button", { name: /^MCP/ }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("list", { name: "Danh sách" }));
  await page.screenshot({ path: `${OUT}/03-a2-empty${SUF}.png`, clip: { x: 260, y: 60, width: 1100, height: 300 } });
});

test("a3 filter keeps the edited item", async ({ page }) => {
  await settings(page);
  const nav = page.getByRole("navigation", { name: "Mục cài đặt" });
  if (await nav.getByRole("button", { name: "Framework" }).count()) {
    await nav.getByRole("button", { name: "Framework" }).click();
    await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  }
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^QA \/ QC Engineer/ })
    .click();
  await page.getByLabel("Chỉ dẫn").fill("Bản nháp chưa lưu");
  await page.getByLabel("Lọc").fill("Developer");
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(
    page,
    page.getByRole("list", { name: "Danh sách" }),
    page
      .getByRole("region")
      .filter({ has: page.getByLabel("Chỉ dẫn") })
      .locator("h3"),
  );
  await page.screenshot({ path: `${OUT}/04-a3-filter${SUF}.png`, clip: { x: 260, y: 60, width: 1100, height: 420 } });
});

test("a4 item content", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page
    .getByRole("group", { name: "Loại" })
    .getByRole("button", { name: /^Agents/ })
    .click();
  const detail = page.getByRole("region", { name: "qa-engineer" });
  const summary = detail.getByText("Nội dung", { exact: true });
  if (await summary.count()) await summary.click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, detail.locator("details"), detail.getByRole("button", { name: "Mở file" }));
  await page.screenshot({ path: `${OUT}/05-a4-content${SUF}.png`, clip: { x: 260, y: 60, width: 1100, height: 560 } });
});

test("a5 orchestration warning", async ({ page }) => {
  await settings(page, { "/r/app": { items: [workflowItem("deploy")], orchestration: { signals: ["hook PreToolUse Agent|Workflow", "/team chỉ người gõ"] } } });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("note"));
  await page.screenshot({ path: `${OUT}/06-a5-lead${SUF}.png`, clip: { x: 260, y: 60, width: 1100, height: 460 } });
});

test("a6 run an ikeTerm workflow", async ({ page }) => {
  await settings(page);
  const nav = page.getByRole("navigation", { name: "Mục cài đặt" });
  if (await nav.getByRole("button", { name: "Framework" }).count()) await nav.getByRole("button", { name: "Framework" }).click();
  else {
    await nav.getByRole("button", { name: "Thư viện agent" }).click();
    await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "ikeTerm" }).click();
  }
  const editor = page.getByRole("region", { name: "Ticket → MR → live test → close" });
  await editor.getByRole("button", { name: "Lưu quy trình" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByRole("button", { name: "Lưu quy trình" }).locator(".."));
  const b = (await editor.getByRole("button", { name: "Lưu quy trình" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/07-a6-run${SUF}.png`, clip: { x: 560, y: Math.max(0, b.y - 160), width: 800, height: 240 } });
});

test("a7 framework error", async ({ page }) => {
  await settings(page, LIBRARY, { frameworkSaveFails: "Không ghi được framework.json: disk full" });
  const nav = page.getByRole("navigation", { name: "Mục cài đặt" });
  if (await nav.getByRole("button", { name: "Framework" }).count()) {
    await nav.getByRole("button", { name: "Framework" }).click();
    await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  } else {
    await nav.getByRole("button", { name: "Thư viện agent" }).click();
    await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "ikeTerm" }).click();
    await page
      .getByRole("group", { name: "Loại" })
      .getByRole("button", { name: /^Agents/ })
      .click();
  }
  const editor = page.getByRole("region", { name: "Product Owner" });
  await editor.getByLabel("Chỉ dẫn").fill("v2");
  await editor.getByRole("button", { name: "Lưu role" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  const alert = page.getByRole("alert").filter({ hasText: "disk full" });
  // the old code shows it in the save bar at the bottom; the new one at the top of the section
  if (await alert.count()) await alert.first().scrollIntoViewIfNeeded();
  await mark(page, alert);
  await page.screenshot({ path: `${OUT}/08-a7-error${SUF}.png` });
});

test("a8 search finds workflows and roles", async ({ page }) => {
  await settings(page);
  await page.getByLabel("Tìm cài đặt").fill("security");
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  const hits = page.getByRole("region", { name: "Framework", exact: true });
  await mark(page, hits, page.getByText("Không có cài đặt nào khớp.").filter({ visible: true }));
  await page.screenshot({ path: `${OUT}/09-a8-search${SUF}.png`, clip: { x: 0, y: 60, width: 1360, height: 420 } });
});

test("a9 leaving a draft asks", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  await page.getByRole("region", { name: "Product Owner" }).getByLabel("Chỉ dẫn").fill("Bản nháp chưa lưu");
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Developer/ })
    .click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(
    page,
    page.locator("[data-confirm]"),
    page
      .getByRole("region")
      .filter({ has: page.getByLabel("Chỉ dẫn") })
      .locator("h3"),
  );
  await page.screenshot({ path: `${OUT}/10-a9-draft${SUF}.png` });
});

test("b2 new workflow name taken", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Quy trình mới" }).click();
  await page.getByRole("region", { name: "Quy trình mới" }).getByLabel("Tên", { exact: true }).fill("Merge request review");
  const editor = page.getByRole("region", { name: "Merge request review" }).last();
  await editor.getByRole("button", { name: "Lưu quy trình" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByRole("alert"), editor.getByRole("button", { name: "Lưu quy trình" }));
  const b = (await editor.getByRole("button", { name: "Lưu quy trình" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/11-b2-name${SUF}.png`, clip: { x: 560, y: Math.max(0, b.y - 300), width: 800, height: 380 } });
});

test("b3 name and description limits", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Quy trình mới" }).click();
  const long = "Ticket → spec → build → review → live test → close (release train)";
  await page.getByRole("region", { name: "Quy trình mới" }).getByLabel("Tên", { exact: true }).fill(long);
  const editor = page
    .getByRole("region")
    .filter({ has: page.getByRole("button", { name: "Lưu quy trình" }) })
    .last();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByLabel("Tên", { exact: true }).locator(".."));
  const b = (await editor.boundingBox())!;
  await page.screenshot({ path: `${OUT}/12-b3-limit${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: 170 } });
});

test("b4 unknown variable", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Quy trình mới" }).click();
  await page.getByRole("region", { name: "Quy trình mới" }).getByLabel("Tên", { exact: true }).fill("Hotfix");
  const editor = page.getByRole("region", { name: "Hotfix" });
  await editor.getByLabel("Tên giai đoạn 1").fill("Fix");
  const task = editor.getByLabel("Việc của bước 1");
  await task.fill("Fix {{task}} from {{tikcet}}");
  await task.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, task, editor.getByText(/Biến lạ/));
  const b = (await task.boundingBox())!;
  await page.screenshot({ path: `${OUT}/13-b4-vars${SUF}.png`, clip: { x: b.x - 40, y: b.y - 120, width: b.width + 80, height: 230 } });
});

test("b5 damaged file", async ({ page }) => {
  await settings(page, LIBRARY, { framework: "{ not json" });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  const section = page.getByRole("region", { name: "Framework" });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, section.getByRole("alert").filter({ hasText: "framework.json" }));
  const b = (await section.boundingBox())!;
  await page.screenshot({ path: `${OUT}/14-b5-broken${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: 260 } });
});

test("b6 cancel", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Bug fix, reproduction first/ })
    .click();
  const editor = page.getByRole("region", { name: "Bug fix, reproduction first" });
  const stage = editor.getByLabel("Tên giai đoạn 1");
  await stage.fill("Sort");
  await editor.getByRole("button", { name: "Hủy" }).click();
  await stage.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, stage, editor.getByRole("button", { name: "Hủy" }));
  const b = (await stage.boundingBox())!;
  await page.screenshot({ path: `${OUT}/15-b6-cancel${SUF}.png`, clip: { x: b.x - 60, y: b.y - 60, width: 800, height: 160 } });
});

test("b7 duplicate", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Bug fix, reproduction first/ })
    .click();
  await page.getByRole("region", { name: "Bug fix, reproduction first" }).getByLabel("Tên giai đoạn 1").fill("Sort");
  const dup = page.getByRole("button", { name: "Nhân đôi" });
  await dup.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, dup);
  const b = (await dup.boundingBox())!;
  await page.screenshot({ path: `${OUT}/16-b7-duplicate${SUF}.png`, clip: { x: b.x - 400, y: b.y - 120, width: 900, height: 170 } });
});

test("b8 delete", async ({ page }) => {
  const wf = { id: "feature-delivery", name: "Ticket → MR → live test → close", description: "", stages: [] };
  const job = {
    id: "j1",
    workflow: wf,
    roles: [],
    agents: {},
    repo: "/r/app",
    cwd: "/r/app",
    task: "Add CSV export",
    ticket: "TB-214",
    at: Date.now(),
    stages: [],
    stage: 0,
    closed: false,
  };
  await settings(page, LIBRARY, { jobs: JSON.stringify([job, { ...job, id: "j2" }]) });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: /^Xoá quy trình/ }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: `${OUT}/17-b8-delete${SUF}.png`, clip: { x: 280, y: 200, width: 800, height: 420 } });
});

test("b9 remembered view", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  const list = page.getByRole("list", { name: "Danh sách" });
  await list.getByRole("button", { name: /^Bug fix, reproduction first/ }).click();
  await page
    .getByRole("region", { name: "Bug fix, reproduction first" })
    .getByRole("group", { name: "Cách sửa" })
    .getByRole("button", { name: "Sơ đồ" })
    .click();
  await list.getByRole("button", { name: /^Merge request review/ }).click();
  const editor = page.getByRole("region", { name: "Merge request review" });
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByRole("group", { name: "Cách sửa" }));
  const b = (await editor.boundingBox())!;
  await page.screenshot({ path: `${OUT}/18-b9-view${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: 320 } });
});

test("b10 back to shipped", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Bug fix, reproduction first/ })
    .click();
  const editor = page.getByRole("region", { name: "Bug fix, reproduction first" });
  await editor.getByLabel("Tên giai đoạn 1").fill("Sort");
  await editor.getByRole("button", { name: "Lưu quy trình" }).click();
  await page.getByRole("button", { name: "Khôi phục mẫu" }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByText(/^mẫu/), page.getByRole("status").filter({ hasText: /mục mẫu/ }), editor.getByRole("button", { name: "Về bản gốc" }));
  const b = (await page.getByRole("button", { name: "Khôi phục mẫu" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/19-b10-shipped${SUF}.png`, clip: { x: b.x - 200, y: b.y - 20, width: 1100, height: 160 } });
  await editor.getByRole("button", { name: "Nhân đôi" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelectorAll("body > div[style*='99999']").forEach((d) => d.remove()));
  await mark(page, editor.getByRole("button", { name: "Về bản gốc" }));
  const r = (await editor.getByRole("button", { name: "Nhân đôi" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/19-b10-reset${SUF}.png`, clip: { x: r.x - 300, y: r.y - 40, width: 900, height: 90 } });
});

test("c2 new role", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  await page.getByRole("button", { name: "+ Role mới" }).click();
  await page.getByRole("region", { name: "Role mới" }).getByLabel("Tên", { exact: true }).fill("Live Tester");
  const editor = page.getByRole("region", { name: "Live Tester" }).last();
  await editor.getByLabel("Chỉ dẫn").fill("Test the build on the live site.");
  const model = editor.getByLabel("Model (khi chưa ghép với agent của repo)").last();
  await model.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, model, editor.getByLabel("Effort").last(), editor.getByRole("alert"));
  const b = (await model.boundingBox())!;
  await page.screenshot({ path: `${OUT}/20-c2-role${SUF}.png`, clip: { x: b.x - 30, y: b.y - 40, width: 860, height: 380 } });
});

test("c3 role in the prompt", async ({ page }) => {
  const mcp = (name: string) => ({ kind: "mcp", name, description: "", whenToUse: null, phases: [], path: `/g/${name}` });
  await settings(page, { ...LIBRARY, global: { items: [mcp("slack"), mcp("playwright"), mcp("claude-in-chrome")], orchestration: null } });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Live Tester/ })
    .click();
  const editor = page.getByRole("region", { name: "Live Tester" });
  const avoid = editor.getByText(/^MCP không dùng/);
  await avoid.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(
    page,
    (await editor.getByRole("group", { name: "MCP không dùng" }).count())
      ? editor.getByRole("group", { name: "MCP không dùng" })
      : avoid.locator("xpath=following-sibling::*[1]"),
  );
  const b = (await avoid.boundingBox())!;
  await page.screenshot({ path: `${OUT}/21-c3-avoid${SUF}.png`, clip: { x: b.x - 30, y: b.y - 200, width: 860, height: 300 } });
});

test("c4 delete role", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Live Tester/ })
    .click();
  await page
    .getByRole("region", { name: "Live Tester" })
    .getByRole("button", { name: /^Xoá role/ })
    .click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: `${OUT}/22-c4-delete${SUF}.png`, clip: { x: 280, y: 200, width: 800, height: 420 } });
});

test("c5 gone skill", async ({ page }) => {
  const { SEED_ROLES, SEED_WORKFLOWS } = await import("../src/lib/frameworkSeed.ts");
  const fw = {
    version: 1,
    roles: SEED_ROLES.map((r) => (r.id === "tester" ? { ...r, skills: [{ scope: "global", name: "old-skill" }] } : r)),
    workflows: SEED_WORKFLOWS,
    bindings: [],
  };
  await settings(page, LIBRARY, { framework: JSON.stringify(fw) });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("group", { name: "Phần của Framework" }).getByRole("button", { name: /^Role/ }).click();
  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /^Live Tester/ })
    .click();
  const group = page.getByRole("region", { name: "Live Tester" }).getByText(/^Skill của role/);
  await group.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("button", { name: /old-skill/ }));
  const b = (await group.boundingBox())!;
  await page.screenshot({ path: `${OUT}/23-c5-gone${SUF}.png`, clip: { x: b.x - 30, y: b.y - 20, width: 860, height: 110 } });
});

test("d stages", async ({ page }) => {
  const { SEED_ROLES } = await import("../src/lib/frameworkSeed.ts");
  const gone = {
    version: 1,
    roles: SEED_ROLES,
    bindings: [],
    workflows: [
      {
        id: "x",
        name: "Hotfix",
        description: "",
        stages: [
          {
            id: "s",
            name: "Fix",
            arrangement: "sequence",
            mode: "auto",
            steps: [{ id: "p", role: "dev", task: "Fix {{task}}" }],
            fixLoop: { fixer: "nobody", max: 2 },
            gate: "Approve the fix",
          },
        ],
      },
    ],
  };
  await settings(page, LIBRARY, { framework: JSON.stringify(gone) });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  const editor = page.getByRole("region", { name: "Hotfix" });
  const add = (await editor.getByRole("group", { name: "Thêm giai đoạn với role" }).count())
    ? editor.getByRole("group", { name: "Thêm giai đoạn với role" })
    : editor.getByRole("button", { name: "+ Thêm giai đoạn" });
  await add.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, add);
  let b = (await add.boundingBox())!;
  await page.screenshot({ path: `${OUT}/24-d1-add${SUF}.png`, clip: { x: b.x - 20, y: b.y - 30, width: 900, height: b.height + 60 } });
  await page.evaluate(() => document.querySelectorAll("body > div[style*='99999']").forEach((d) => d.remove()));
  const fixer = editor.getByLabel("Người sửa");
  await fixer.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await mark(page, fixer, editor.getByText(/sau giai đoạn \(để trống/));
  b = (await fixer.boundingBox())!;
  await page.screenshot({ path: `${OUT}/25-d8-d9${SUF}.png`, clip: { x: b.x - 160, y: b.y - 20, width: 900, height: 110 } });
});

test("e gate rules", async ({ page }) => {
  const rule = {
    id: "g1",
    repo: "/r/app",
    workflow: "feature",
    label: "Chờ duyệt kế hoạch",
    field: "status",
    equals: "GATE1",
    show: "plan.summary",
    actions: [{ label: "Duyệt", prompt: "duyệt {{runId}}" }],
  };
  await settings(page, LIBRARY, { gateRules: JSON.stringify([rule, { ...rule, id: "g2", workflow: "old-feature", label: "Chờ duyệt cũ" }]) });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: "Phần của Framework" })
    .getByRole("button", { name: /^Luật gate/ })
    .click();
  const detail = page.getByRole("region", { name: /^Luật gate/ });
  await detail.getByRole("button", { name: "+ Thêm luật" }).click();
  await detail.getByLabel("Tên nút 1").fill("");
  await detail.getByLabel("Prompt của nút 1").fill("duyệt {{runId}}");
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("group", { name: "Luật của quy trình không còn" }));
  let b = (await detail.boundingBox())!;
  await page.screenshot({ path: `${OUT}/26-e1-orphan${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: 230 } });
  await page.evaluate(() => document.querySelectorAll("body > div[style*='99999']").forEach((d) => d.remove()));
  const save = detail.getByRole("button", { name: "Lưu luật" });
  await save.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await mark(page, detail.getByRole("alert"), detail.getByLabel("Tên nút 1"));
  b = (await save.boundingBox())!;
  await page.screenshot({ path: `${OUT}/27-e2-unnamed${SUF}.png`, clip: { x: b.x - 20, y: Math.max(0, b.y - 420), width: 900, height: 470 } });
});

test("f repo mapping", async ({ page }) => {
  const { SEED_ROLES, SEED_WORKFLOWS } = await import("../src/lib/frameworkSeed.ts");
  const fw = { version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [{ repo: "/r/app", role: "qa", agent: "old-qa" }] };
  await settings(page, LIBRARY, { framework: JSON.stringify(fw) });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page
    .getByRole("group", { name: "Phần của Framework" })
    .getByRole("button", { name: /^Ghép repo/ })
    .click();
  const qa = page.getByLabel("Agent của repo cho role QA / QC Engineer");
  await qa.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, qa);
  let b = (await qa.boundingBox())!;
  await page.screenshot({ path: `${OUT}/28-f1-gone${SUF}.png`, clip: { x: b.x - 220, y: b.y - 50, width: 900, height: 120 } });
  await page.evaluate(() => document.querySelectorAll("body > div[style*='99999']").forEach((d) => d.remove()));
  const skills = page.getByText("Skill của repo cho từng role").first();
  if (await skills.count()) {
    await skills.scrollIntoViewIfNeeded();
    await mark(page, skills.locator(".."));
  }
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/29-f3-empty${SUF}.png`, fullPage: false, clip: { x: 260, y: 400, width: 1000, height: 400 } });
});

test("g3 import skill", async ({ page }) => {
  const { SEED_ROLES, SEED_WORKFLOWS } = await import("../src/lib/frameworkSeed.ts");
  const skill = (name: string, path: string) => ({ kind: "skill", name, description: "Review checklist", whenToUse: null, phases: [], path });
  const fw = {
    version: 1,
    roles: SEED_ROLES.map((r) => (r.id === "ba" ? { ...r, skills: [{ scope: "global", name: "review-checklist" }] } : r)),
    workflows: SEED_WORKFLOWS,
    bindings: [],
  };
  await settings(
    page,
    { ...LIBRARY, global: { items: [skill("review-checklist", "/h/.claude/skills/review-checklist/SKILL.md")], orchestration: null } },
    { framework: JSON.stringify(fw) },
  );
  await page.getByRole("button", { name: "Thư viện agent" }).click();
  await page.getByRole("group", { name: "Phạm vi" }).getByRole("button", { name: "Global" }).click();
  await page
    .getByRole("group", { name: "Loại" })
    .getByRole("button", { name: /^Skills/ })
    .click();
  await page.getByRole("region", { name: "review-checklist" }).getByRole("button", { name: "Nhập vào ikeTerm" }).click();
  await page.waitForTimeout(800);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: `${OUT}/30-g3-import${SUF}.png`, clip: { x: 280, y: 200, width: 800, height: 420 } });
});

test("h3 export import", async ({ page }) => {
  const { SEED_ROLES } = await import("../src/lib/frameworkSeed.ts");
  const file = {
    kind: "iketerm-framework",
    version: 1,
    framework: { version: 1, roles: SEED_ROLES, workflows: [{ id: "docs", name: "Docs only", description: "", stages: [] }], bindings: [] },
    gateRules: [],
  };
  await settings(page, LIBRARY, { importText: JSON.stringify(file), pickFolder: "/x/fw.json" });
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  const imp = page.getByRole("button", { name: "Nhập…" });
  if (await imp.count()) await imp.click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("button", { name: "Xuất…" }), imp, page.getByRole("region", { name: "Nhập framework" }));
  const b = (await page.getByRole("group", { name: "Phần của Framework" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/31-h3-import${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: 1070, height: 220 } });
});
