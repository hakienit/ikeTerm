import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";
import { english, saveFrame, t } from "./design-frame";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";

/**
 * Not a test: IKE-238. Saves the frames of the Framework module (docs/design/manifest.js) from mock data only;
 * a frame is saved only when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-framework --workers=1 --timeout=20000`
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const text = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" });

const fake: Fake = {
  repo: "/r/app",
  library: {
    "/r/app": {
      items: [
        { kind: "workflow", name: "deploy", description: "Deploy app to prod", whenToUse: null, phases: [], path: "/r/app/.claude/workflows/deploy.js" },
        { kind: "agent", name: "qa-engineer", description: "QA testing", whenToUse: null, phases: [], path: "/r/app/.claude/agents/qa-engineer.md" },
      ],
      orchestration: null,
    },
    global: { items: [], orchestration: null },
  },
  framework: JSON.stringify({
    version: 1,
    roles: SEED_ROLES,
    workflows: SEED_WORKFLOWS,
    bindings: [{ repo: "/r/app", role: "qa", agent: "qa-engineer" }],
  }),
  gateRules: JSON.stringify([
    {
      id: "g1",
      repo: "/r/app",
      workflow: "feature-delivery",
      label: "Approve release plan",
      field: "status",
      equals: "GATE1",
      show: "plan.summary",
      actions: [{ label: "Approve", prompt: "approve {{runId}}" }],
    },
  ]),
};

async function settings(page: Page, over: Fake = {}) {
  await english(page);
  await installTauri(page, { ...fake, ...over } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await button(page, t("Cài đặt"), { exact: true }).click();
  await page.waitForTimeout(400);
}

async function openFrameworkSection(page: Page, section: "Workflow" | "Role" | "Ghép repo" | "Luật gate" = "Workflow") {
  const nav = page.getByRole("navigation", { name: t("Mục cài đặt") });
  const fw = nav.getByRole("button", { name: "Framework" });
  if (!(await fw.isVisible())) {
    throw new Error("Framework section not accessible");
  }
  await fw.click();
  await page.waitForTimeout(300);

  const fwParts = page.getByRole("group", { name: "Phần của Framework" });
  const btn = fwParts.getByRole("button", { name: new RegExp(section) });
  if (await btn.count()) {
    await btn.click();
    await page.waitForTimeout(400);
  }
}

test("framework.workflows", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Workflow");

  const list = page.getByRole("list", { name: "Danh sách" });
  const filter = page.getByLabel(t("Lọc"));

  await saveFrame(page, "framework.workflows", {
    A1: list,
    A3: filter,
    B1: page.getByRole("button", { name: /Bug fix/ }).first(),
    B2: button(page, "+ Workflow mới"),
    B10: button(page, t("Khôi phục mẫu")),
  });
});

test("framework.workflow.form", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Workflow");

  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /Bug fix/ })
    .first()
    .click();
  await page.waitForTimeout(300);

  const editor = page.getByRole("region", { name: /Bug fix/ }).first();

  await saveFrame(page, "framework.workflow.form", {
    B3: editor.getByLabel("Tên", { exact: true }),
    B4: editor.getByLabel("Mô tả một dòng"),
    B5: button(page, "Lưu workflow"),
    B6: button(page, t("Hủy")),
    B7: button(page, t("Nhân đôi")),
    B8: button(page, /Xoá/),
    B9: editor.getByRole("group", { name: "Cách sửa" }),
    D1: button(page, "+ Thêm chặng"),
    D2: editor.getByLabel("Tên chặng 1"),
  });
});

test("framework.workflow.dirty", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Workflow");

  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /Bug fix/ })
    .first()
    .click();
  await page.waitForTimeout(300);

  const editor = page.getByRole("region", { name: /Bug fix/ }).first();
  await editor.getByLabel("Tên", { exact: true }).fill("Bug fix (modified)");
  await page.waitForTimeout(300);

  await saveFrame(page, "framework.workflow.dirty", {
    B4: button(page, t("Lưu")),
    B6: button(page, t("Bỏ thay đổi")),
  });
});

test("framework.workflow.diagram", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Workflow");

  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /Bug fix/ })
    .first()
    .click();
  await page.waitForTimeout(300);

  const editor = page.getByRole("region", { name: /Bug fix/ }).first();
  const diagBtn = editor.getByRole("group", { name: "Cách sửa" }).getByRole("button", { name: "Sơ đồ" });
  if (await diagBtn.count()) {
    await diagBtn.click();
    await page.waitForTimeout(400);
  }

  await saveFrame(page, "framework.workflow.diagram", {
    D4: editor.locator("svg, [role='img']").first(),
    D5: editor.getByText(/triage/i),
  });
});

test("framework.roles", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Role");

  const list = page.getByRole("list", { name: "Danh sách" });

  await saveFrame(page, "framework.roles", {
    C1: list,
    C2: button(page, "+ Role mới"),
    C5: page.getByRole("button", { name: /Product Owner/ }).first(),
  });
});

test("framework.role", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Role");

  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /Product Owner/ })
    .first()
    .click();
  await page.waitForTimeout(300);

  const editor = page.getByRole("region", { name: "Product Owner" }).first();

  await saveFrame(page, "framework.role", {
    C2: editor.getByLabel("Tên", { exact: true }),
    C3: editor.getByLabel("Chỉ dẫn"),
    C4: button(page, t("Lưu role")),
  });
});

test("framework.bindings", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Ghép repo");

  await saveFrame(page, "framework.bindings", {
    F1: page.getByRole("heading", { name: /Ghép role với agent/ }),
    F2: page.getByRole("combobox").first(),
    F3: text(page, "Skill của repo"),
    H2: page.getByText(/sau chặng/i),
  });
});

test("framework.gate-rules", async ({ page }) => {
  await settings(page);
  await openFrameworkSection(page, "Luật gate");

  const ruleSection = page.getByRole("region", { name: /Luật gate/ });

  if (await ruleSection.count()) {
    await saveFrame(page, "framework.gate-rules", {
      E1: button(page, "+ Thêm luật"),
      E5: ruleSection.getByRole("button", { name: "Sửa" }).first(),
    });
  }
});

test("framework.library", async ({ page }) => {
  await settings(page);
  const nav = page.getByRole("navigation", { name: t("Mục cài đặt") });
  await nav.getByRole("button", { name: "Thư viện agent" }).click();
  await page.waitForTimeout(300);

  const scopeGroup = page.getByRole("group", { name: "Phạm vi" });
  await scopeGroup.getByRole("button", { name: "Repo" }).click();
  await page.waitForTimeout(300);

  const typeGroup = page.getByRole("group", { name: "Loại" });
  await typeGroup.getByRole("button", { name: /Workflows/ }).click();
  await page.waitForTimeout(300);

  await saveFrame(page, "framework.library", {
    A2: scopeGroup,
    A4: page.getByRole("button", { name: /deploy/ }).first(),
    A5: page.getByRole("note"),
    A6: button(page, "Chạy…").first(),
  });
});

test("framework.library.skills", async ({ page }) => {
  await settings(page, {
    library: {
      "/r/app": { items: [], orchestration: null },
      global: {
        items: [{ kind: "skill", name: "code-review", description: "Review code", whenToUse: null, phases: [], path: "/g/review" }],
        orchestration: null,
      },
    },
  });

  const nav = page.getByRole("navigation", { name: t("Mục cài đặt") });
  await nav.getByRole("button", { name: "Thư viện agent" }).click();
  await page.waitForTimeout(300);

  const scopeGroup = page.getByRole("group", { name: "Phạm vi" });
  await scopeGroup.getByRole("button", { name: "ikeTerm" }).click();
  await page.waitForTimeout(300);

  const typeGroup = page.getByRole("group", { name: "Loại" });
  await typeGroup.getByRole("button", { name: /Skills/ }).click();
  await page.waitForTimeout(300);

  await saveFrame(page, "framework.library.skills", {
    G1: page.getByRole("list", { name: "Danh sách" }),
    G2: text(page, /Dùng bởi/),
    G4: button(page, /Tạo skill/).first(),
  });
});

test("framework.search", async ({ page }) => {
  await settings(page);
  const nav = page.getByRole("navigation", { name: t("Mục cài đặt") });
  await button(page, t("Quay lại")).click();
  await page.waitForTimeout(300);

  const searchBox = page.getByLabel(t("Tìm cài đặt"));
  await searchBox.fill("security");
  await page.waitForTimeout(300);

  await saveFrame(page, "framework.search", {
    A8: page.getByRole("region", { name: "Framework", exact: true }),
  });
});

test("framework.error", async ({ page }) => {
  await settings(page, { frameworkSaveFails: "Cannot write: disk full" });
  await openFrameworkSection(page, "Role");

  await page
    .getByRole("list", { name: "Danh sách" })
    .getByRole("button", { name: /Product Owner/ })
    .first()
    .click();
  await page.waitForTimeout(300);

  const editor = page.getByRole("region", { name: "Product Owner" }).first();
  await editor.getByLabel("Chỉ dẫn").fill("v2");

  const saveBtn = button(page, t("Lưu role"));
  await saveBtn.click();
  await page.waitForTimeout(500);

  await saveFrame(page, "framework.error", {
    A7: page.getByRole("alert").filter({ hasText: /disk full/ }),
  });
});

test("framework.broken", async ({ page }) => {
  await settings(page, { framework: "{ invalid json" });

  const section = page.getByRole("region", { name: "Framework" });

  await saveFrame(page, "framework.broken", {
    H1: section.getByRole("alert").filter({ hasText: /framework.json/ }),
    B5: section.getByRole("alert"),
  });
});
