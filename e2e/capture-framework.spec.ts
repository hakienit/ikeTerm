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

const workflowItem = (name: string) => ({ kind: "workflow", name, description: "After approval. Args: { ticket }", whenToUse: null, phases: [], path: `/r/app/.claude/workflows/${name}.js` });
const agentItem = (name: string) => ({ kind: "agent", name, description: "Checks the build against the acceptance criteria", whenToUse: null, phases: [], path: `/r/app/.claude/agents/${name}.md` });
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
      Object.assign(d.style, { position: "fixed", left: `${b.x - 5}px`, top: `${b.y - 5}px`, width: `${b.width + 10}px`, height: `${b.height + 10}px`, border: "3px solid #ef4444", borderRadius: "10px", zIndex: "99999", pointerEvents: "none" });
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
  await mark(page, fw, nav.getByRole("button", { name: "Thư viện agent" }).filter({ visible: true }), page.getByRole("group", { name: "Phần của Framework" }), page.getByRole("group", { name: "Phạm vi" }));
  await page.screenshot({ path: `${OUT}/01-a1-section${SUF}.png` });
});

test("a1 library links to framework", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page.getByRole("group", { name: "Loại" }).getByRole("button", { name: /^Agents/ }).click();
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
  await page.getByRole("list", { name: "Danh sách" }).getByRole("button", { name: /^QA \/ QC Engineer/ }).click();
  await page.getByLabel("Chỉ dẫn").fill("Bản nháp chưa lưu");
  await page.getByLabel("Lọc").fill("Developer");
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.getByRole("list", { name: "Danh sách" }), page.getByRole("region").filter({ has: page.getByLabel("Chỉ dẫn") }).locator("h3"));
  await page.screenshot({ path: `${OUT}/04-a3-filter${SUF}.png`, clip: { x: 260, y: 60, width: 1100, height: 420 } });
});

test("a4 item content", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Thư viện agent" }).click();
  await page.getByRole("group", { name: "Loại" }).getByRole("button", { name: /^Agents/ }).click();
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
  await editor.getByRole("button", { name: "Lưu workflow" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByRole("button", { name: "Lưu workflow" }).locator(".."));
  const b = (await editor.getByRole("button", { name: "Lưu workflow" }).boundingBox())!;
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
    await page.getByRole("group", { name: "Loại" }).getByRole("button", { name: /^Agents/ }).click();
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
  await page.getByRole("list", { name: "Danh sách" }).getByRole("button", { name: /^Developer/ }).click();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, page.locator("[data-confirm]"), page.getByRole("region").filter({ has: page.getByLabel("Chỉ dẫn") }).locator("h3"));
  await page.screenshot({ path: `${OUT}/10-a9-draft${SUF}.png` });
});

test("b2 new workflow name taken", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Workflow mới" }).click();
  await page.getByRole("region", { name: "Workflow mới" }).getByLabel("Tên", { exact: true }).fill("Merge request review");
  const editor = page.getByRole("region", { name: "Merge request review" }).last();
  await editor.getByRole("button", { name: "Lưu workflow" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByRole("alert"), editor.getByRole("button", { name: "Lưu workflow" }));
  const b = (await editor.getByRole("button", { name: "Lưu workflow" }).boundingBox())!;
  await page.screenshot({ path: `${OUT}/11-b2-name${SUF}.png`, clip: { x: 560, y: Math.max(0, b.y - 300), width: 800, height: 380 } });
});

test("b3 name and description limits", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Workflow mới" }).click();
  const long = "Ticket → spec → build → review → live test → close (release train)";
  await page.getByRole("region", { name: "Workflow mới" }).getByLabel("Tên", { exact: true }).fill(long);
  const editor = page.getByRole("region").filter({ has: page.getByRole("button", { name: "Lưu workflow" }) }).last();
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await mark(page, editor.getByLabel("Tên", { exact: true }).locator(".."));
  const b = (await editor.boundingBox())!;
  await page.screenshot({ path: `${OUT}/12-b3-limit${SUF}.png`, clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: 170 } });
});

test("b4 unknown variable", async ({ page }) => {
  await settings(page);
  await page.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Framework" }).click();
  await page.getByRole("button", { name: "+ Workflow mới" }).click();
  await page.getByRole("region", { name: "Workflow mới" }).getByLabel("Tên", { exact: true }).fill("Hotfix");
  const editor = page.getByRole("region", { name: "Hotfix" });
  await editor.getByLabel("Tên chặng 1").fill("Fix");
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
