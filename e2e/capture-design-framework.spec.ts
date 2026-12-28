import { expect, test, type Page } from "@playwright/test";
import { bootApp, saveFrame, t } from "./design-frame";
import type { Fake } from "./mock";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { AG, ID, PATH, REPO, agent, card, dept, ikeUse, repoUse, team, world } from "./org";

/**
 * Not a test: IKE-238. Saves the frames of the Framework module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen. Framework is Settings › Framework (workflows, roles, repo
 * bindings, gate rules, import and export) and the agent library, Settings › Agent library.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-framework --workers=1 --timeout=25000 --output /tmp/pw-fw > /tmp/fw.out 2>&1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const starts = (s: string) => new RegExp(`^${esc(s)}`);
const confirm = (page: Page) => page.locator("[data-confirm]");

/** A shipped framework with changes: roles and workflows are the shipped sets. */
const fw = (edit: (f: any) => void = () => {}) => {
  const f = { version: 1, roles: structuredClone(SEED_ROLES) as any[], workflows: structuredClone(SEED_WORKFLOWS) as any[], bindings: [] as any[] };
  edit(f);
  return JSON.stringify(f);
};
const item = (kind: string, name: string, extra: object = {}) => ({
  kind,
  name,
  description: `${name} ${kind}`,
  whenToUse: null,
  phases: [],
  path: `/r/app/.claude/${kind}s/${name}.md`,
  ...extra,
});
const rule = (over: object = {}) => ({
  id: "g1",
  repo: "/r/app",
  workflow: "feature-delivery",
  label: "Approve release plan",
  field: "status",
  equals: "GATE1",
  show: "plan.summary",
  actions: [{ label: "Approve", prompt: "approve {{runId}}" }],
  ...over,
});
const base: Fake = {
  repo: "/r/app",
  library: {
    "/r/app": {
      items: [
        item("workflow", "feature-delivery", { whenToUse: "After approval. Args: { ticket }", phases: [{ title: "Plan", detail: "" }] }),
        item("agent", "developer"),
        item("agent", "qa-engineer"),
        item("agent", "tech-lead"),
        item("skill", "tdd"),
        item("skill", "security-review"),
      ],
      orchestration: null,
    },
    global: { items: [item("skill", "code-review", { path: "/g/skills/code-review/SKILL.md" })], orchestration: null },
    iketerm: { items: [item("skill", "spec-writing", { path: "/d/skills/spec-writing/SKILL.md", origin: "global" })], orchestration: null },
  },
} as any;

/** Settings, on a section; `part` picks a part of Framework. */
async function open(page: Page, over: Fake = {}, section: "Framework" | "Thư viện agent" = "Framework", part?: string) {
  await bootApp(page, { ...base, ...over });
  await page.getByRole("button", { name: t("Cài đặt"), exact: true }).click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: t(section), exact: true })
    .click();
  if (part)
    await page
      .getByRole("group", { name: t("Phần của Framework") })
      .getByRole("button", { name: starts(t(part)) })
      .click();
  await page.waitForTimeout(400);
}
const wf = (page: Page, name = "Ticket → MR → live test → close") => page.getByRole("region", { name, exact: true });
const role = (page: Page, name = "Product Owner") => page.getByRole("region", { name, exact: true });
const list = (page: Page) => page.getByRole("list", { name: t("Danh sách") });
const library = (page: Page, scope: "Repo" | "Global" | "ikeTerm", kind: RegExp) =>
  page
    .getByRole("group", { name: t("Phạm vi") })
    .getByRole("button", { name: scope })
    .click()
    .then(() =>
      page
        .getByRole("group", { name: t("Loại") })
        .getByRole("button", { name: kind })
        .click(),
    );

// ---- the agent library: A1 A2 A4 A5 A6 G1–G4

test("framework.library", async ({ page }) => {
  await open(page, {}, "Thư viện agent");
  const detail = page.getByRole("region", { name: "feature-delivery", exact: true });
  await expect(detail).toBeVisible();
  await saveFrame(page, "framework.library", {
    A1: page.getByRole("heading", { name: t("Thư viện agent"), exact: true }),
    A2: page.getByRole("group", { name: t("Loại") }),
    A4: detail.getByRole("button", { name: t("Mở file") }),
    A6: detail.getByRole("button", { name: t("Chạy…") }),
  });
});

test("framework.library.lead", async ({ page }) => {
  const lib = structuredClone((base as any).library);
  lib["/r/app"].orchestration = { signals: ["CLAUDE.md names a lead", "a hook guards Workflow"] };
  await open(page, { library: lib }, "Thư viện agent");
  await saveFrame(page, "framework.library.lead", { A5: page.getByRole("note").getByText(t("Repo có vẻ tự điều phối.")) });
});

test("framework.library.own", async ({ page }) => {
  await open(page, {}, "Thư viện agent");
  await library(page, "ikeTerm", /^Workflows/);
  await saveFrame(page, "framework.library.own", {
    A2: page.getByRole("group", { name: t("Phạm vi") }),
    A1: page.getByRole("button", { name: t("Mở Framework › {part}", { part: t("Quy trình") }) }),
  });
});

test("framework.library.rules-empty", async ({ page }) => {
  await open(page, {}, "Thư viện agent");
  await library(page, "ikeTerm", /^Rules/);
  await saveFrame(page, "framework.library.rules-empty", {
    A2: page.getByText(t("ikeTerm chưa có rule riêng. Rule của repo và của máy xem ở phạm vi Repo và Global.")),
  });
});

test("framework.library.skills", async ({ page }) => {
  await open(page, { framework: fw((f) => (f.roles.find((r: any) => r.id === "po").skills = [{ scope: "iketerm", name: "spec-writing" }])) });
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: t("Thư viện agent"), exact: true })
    .click();
  await library(page, "ikeTerm", /^Skills/);
  await expect(page.getByRole("region", { name: "spec-writing", exact: true })).toBeVisible();
  await saveFrame(page, "framework.library.skills", {
    G1: list(page).getByText(t("nhập từ {src}", { src: "global" })),
    G2: page.getByText(starts(`${t("Dùng bởi")}:`)),
    G4: page.getByRole("button", { name: t("Tạo skill mới từ một việc…") }),
  });
});

test("framework.library.import", async ({ page }) => {
  await open(page, { framework: fw((f) => (f.roles.find((r: any) => r.id === "dev").skills = [{ scope: "global", name: "code-review" }])) }, "Thư viện agent");
  await library(page, "Global", /^Skills/);
  const detail = page.getByRole("region", { name: "code-review", exact: true });
  await saveFrame(page, "framework.library.import", { G3: detail.getByRole("button", { name: t("Nhập vào ikeTerm") }) });
});

test("framework.library.import-confirm", async ({ page }) => {
  await open(page, { framework: fw((f) => (f.roles.find((r: any) => r.id === "dev").skills = [{ scope: "global", name: "code-review" }])) }, "Thư viện agent");
  await library(page, "Global", /^Skills/);
  await page
    .getByRole("region", { name: "code-review", exact: true })
    .getByRole("button", { name: t("Nhập vào ikeTerm") })
    .click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.library.import-confirm", { G3: confirm(page).getByText(/code-review/) });
});

// ---- workflows: A3 B1–B10 D1–D9

test("framework.workflows", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await saveFrame(page, "framework.workflows", {
    A3: page.getByLabel(t("Lọc"), { exact: true }),
    B1: list(page).getByRole("button", { name: /Bug fix, reproduction first/ }),
    B2: page.getByRole("button", { name: t("+ Quy trình mới") }),
    B10: page.getByRole("button", { name: t("Khôi phục mẫu") }),
    H3: page.getByRole("button", { name: t("Xuất…") }),
  });
});

test("framework.workflow.form", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1900 });
  await open(page, {}, "Framework", "Quy trình");
  const w = wf(page);
  await expect(w).toBeVisible();
  await saveFrame(page, "framework.workflow.form", {
    B3: w.getByLabel(t("Tên"), { exact: true }),
    B5: w.getByRole("button", { name: t("Lưu quy trình") }),
    B7: w.getByRole("button", { name: t("Nhân đôi") }),
    B8: w.getByRole("button", { name: t("Xoá quy trình {name}", { name: "Ticket → MR → live test → close" }) }),
    B9: w.getByRole("group", { name: t("Cách sửa") }),
    D1: w.getByRole("group", { name: t("Thêm giai đoạn với role") }),
    D2: w.getByLabel(t("Tên giai đoạn {n}", { n: 1 })),
    D3: w.getByRole("button", { name: t("Xuống"), exact: true }).first(),
    D6: w.getByRole("button", { name: t("Xoá giai đoạn {n}", { n: 1 }) }),
    D7: w.getByRole("button", { name: t("+ Thêm bước") }).first(),
    D8: w.getByLabel(t("Số vòng sửa")),
    D9: w.getByLabel(t("Gate của giai đoạn {n}", { n: 1 })),
  });
});

test("framework.workflow.dirty", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  const w = wf(page);
  await w.getByLabel(t("Tên"), { exact: true }).fill("Feature delivery (edited)");
  await saveFrame(page, "framework.workflow.dirty", {
    B3: page.getByRole("region", { name: "Feature delivery (edited)", exact: true }).getByLabel(t("Tên"), { exact: true }),
    B6: page.getByRole("button", { name: t("Hủy"), exact: true }),
  });
});

test("framework.workflow.problems", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1900 });
  await open(page, {}, "Framework", "Quy trình");
  const w = wf(page);
  await w.getByLabel(t("Tên giai đoạn {n}", { n: 2 })).fill("");
  await w
    .getByLabel(t("Việc của bước {n}", { n: 1 }))
    .first()
    .fill("Do {{task}} for {{foo}}");
  await saveFrame(page, "framework.workflow.problems", {
    B4: w.getByRole("alert").getByText(t("Có giai đoạn chưa có tên.")),
    D7: w.getByText(t("Biến lạ: {vars}. Chỉ có {known}.", { vars: "{{foo}}", known: "{{task}} {{ticket}} {{prev}}" })),
  });
});

test("framework.workflow.new", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await page.getByRole("button", { name: t("+ Quy trình mới") }).click();
  const w = page.getByRole("region", { name: t("Quy trình mới"), exact: true });
  await expect(w).toBeVisible();
  await saveFrame(page, "framework.workflow.new", {
    B2: w.getByRole("heading", { name: t("Quy trình mới") }),
    B4: w.getByRole("alert").getByText(t("Quy trình chưa có tên.")),
    B6: w.getByRole("button", { name: t("Hủy"), exact: true }),
  });
});

test("framework.workflow.duplicate", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await wf(page)
    .getByRole("button", { name: t("Nhân đôi") })
    .click();
  const copy = list(page).getByRole("button", { name: /\(2\)/ });
  await expect(copy).toBeVisible();
  await saveFrame(page, "framework.workflow.duplicate", { B7: copy });
});

test("framework.workflow.delete", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await wf(page)
    .getByRole("button", { name: t("Xoá quy trình {name}", { name: "Ticket → MR → live test → close" }) })
    .click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.workflow.delete", {
    B8: confirm(page).getByText(t("Xoá quy trình {name}?", { name: "Ticket → MR → live test → close" })),
  });
});

test("framework.workflow.restored", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await wf(page)
    .getByRole("button", { name: t("Xoá quy trình {name}", { name: "Ticket → MR → live test → close" }) })
    .click();
  await confirm(page).getByRole("button").last().click();
  await expect(confirm(page)).toHaveCount(0);
  await page.getByRole("button", { name: t("Khôi phục mẫu") }).click();
  const done = page.getByRole("status").getByText(/Added back/);
  await expect(done).toBeVisible();
  await saveFrame(page, "framework.workflow.restored", { B10: done });
});

test("framework.workflow.diagram", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1500 });
  await open(page, {}, "Framework", "Quy trình");
  const w = wf(page);
  await w
    .getByRole("group", { name: t("Cách sửa") })
    .getByRole("button", { name: t("Sơ đồ") })
    .click();
  const canvas = page.getByTestId("workflow-canvas");
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(600);
  await canvas.getByRole("group", { name: starts(`${t("Giai đoạn")} 2: `) }).click();
  const editor = page.getByRole("group", { name: `${t("Giai đoạn")} 2`, exact: true });
  await expect(editor).toBeVisible();
  await saveFrame(page, "framework.workflow.diagram", {
    B9: w.getByRole("group", { name: t("Cách sửa") }).getByRole("button", { name: t("Sơ đồ"), pressed: true }),
    D4: canvas,
    D5: editor,
    D3: editor.getByRole("button", { name: t("Lên"), exact: true }),
  });
});

// ---- roles: C1–C5

test("framework.roles", async ({ page }) => {
  await open(page, {}, "Framework", "Role");
  await saveFrame(page, "framework.roles", {
    C1: list(page).getByRole("button", { name: /Product Owner/ }),
    C2: page.getByRole("button", { name: t("+ Role mới") }),
  });
});

test("framework.role", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1500 });
  await open(page, {}, "Framework", "Role");
  const r = role(page);
  await expect(r).toBeVisible();
  await saveFrame(page, "framework.role", {
    C1: page.getByText(t("PM / Orchestrator là tab Claude của bạn: điều phối và hỏi bạn ở mỗi gate, không có chỉ dẫn riêng.")),
    C3: r.getByLabel(t("Tiêu chí xong")),
    C4: r.getByRole("button", { name: t("Lưu role") }),
  });
});

test("framework.role.skills", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1500 });
  await open(
    page,
    {
      framework: fw(
        (f) =>
          (f.roles.find((r: any) => r.id === "po").skills = [
            { scope: "iketerm", name: "spec-writing" },
            { scope: "global", name: "retired-skill" },
          ]),
      ),
    },
    "Framework",
    "Role",
  );
  const group = role(page).getByRole("group", { name: t("Skill của role") });
  await expect(group.getByRole("button", { name: new RegExp(esc(t("(không còn)"))) })).toBeVisible();
  await saveFrame(page, "framework.role.skills", { C5: group.getByRole("button", { name: new RegExp(esc(t("(không còn)"))) }) });
});

test("framework.role.dirty", async ({ page }) => {
  await open(page, {}, "Framework", "Role");
  await role(page).getByLabel(t("Chỉ dẫn")).fill("Own the backlog and say no to scope creep.");
  await saveFrame(page, "framework.role.dirty", {
    C3: role(page).getByLabel(t("Chỉ dẫn")),
    C4: page.getByRole("button", { name: t("Hủy"), exact: true }),
  });
});

test("framework.role.new", async ({ page }) => {
  await open(page, {}, "Framework", "Role");
  await page.getByRole("button", { name: t("+ Role mới") }).click();
  const r = page.getByRole("region", { name: t("Role mới"), exact: true });
  await r.getByLabel(t("Tên"), { exact: true }).fill("Developer");
  await saveFrame(page, "framework.role.new", {
    C2: page.getByRole("heading", { name: "Developer" }),
    C4: page.getByRole("alert").getByText(t("Đã có role tên này.")),
  });
});

test("framework.role.delete", async ({ page }) => {
  await open(page, {}, "Framework", "Role");
  await role(page)
    .getByRole("button", { name: t("Xoá role {name}", { name: "Product Owner" }) })
    .click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.role.delete", { C4: confirm(page).getByText(starts(t("Xoá role {name}", { name: "Product Owner" }))) });
});

// ---- bindings of a repo: F1–F3 H2

test("framework.bindings", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 1200 });
  await open(
    page,
    {
      framework: fw((f) => {
        f.bindings = [{ repo: "/r/app", role: "qa", agent: "qa-engineer" }];
        f.repoSkills = { "/r/app": { dev: ["tdd", "old-skill"] } };
      }),
    },
    "Framework",
    "Ghép repo",
  );
  await saveFrame(page, "framework.bindings", {
    F1: page.getByRole("heading", { name: t("Ghép role với agent của repo") }),
    F2: page.getByText(starts(t("Gợi ý: {agent}", { agent: "" }))),
    F3: page.getByRole("heading", { name: t("Skill của repo cho từng role") }),
    H2: page.getByText(
      t(
        "Cách đóng ticket và các cột của Bảng việc cho repo này được sửa ngay chỗ dùng: hộp Đóng ticket và nút Cột ở Bảng việc. Chúng lưu và xuất cùng framework.",
      ),
    ),
  });
});

test("framework.bindings.empty", async ({ page }) => {
  await open(page, { library: { "/r/app": { items: [], orchestration: null } } as any }, "Framework", "Ghép repo");
  await saveFrame(page, "framework.bindings.empty", {
    F1: page.getByText(t("Repo này chưa có agent riêng (.claude/agents). Mọi role chạy bằng chỉ dẫn và model của ikeTerm.")),
    F3: page.getByText(t("Repo này chưa có skill riêng (.claude/skills).")),
  });
});

// ---- gate rules of a repo: E1–E5

const gates = [rule(), rule({ id: "g2", repo: null, label: "Sign off the release" })];

test("framework.gate-rules", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await saveFrame(page, "framework.gate-rules", {
    E1: sec.getByRole("button", { name: t("+ Thêm luật") }),
    E4: sec.getByText(t("mọi repo"), { exact: true }),
    E5: sec.getByRole("button", { name: t("Xoá luật {name}", { name: "Approve release plan" }) }),
  });
});

test("framework.gate-rules.orphans", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify([rule(), rule({ id: "g3", workflow: "old-feature", label: "Old rule" })]) }, "Framework", "Luật gate của repo");
  const orphans = page.getByRole("group", { name: t("Luật của quy trình không còn") });
  await expect(orphans).toBeVisible();
  await saveFrame(page, "framework.gate-rules.orphans", {
    E1: orphans.getByRole("button", { name: t("Gắn vào {workflow}", { workflow: "feature-delivery" }) }),
  });
});

test("framework.gate-rules.edit", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec
    .getByRole("button", { name: t("Sửa"), exact: true })
    .first()
    .click();
  await expect(sec.getByRole("button", { name: t("Lưu luật") })).toBeVisible();
  await saveFrame(page, "framework.gate-rules.edit", {
    E2: sec.getByRole("button", { name: t("+ Thêm nút") }),
    E4: sec.getByRole("checkbox", { name: t("Áp dụng cho mọi repo có quy trình cùng tên") }),
    E5: sec.getByRole("button", { name: t("Lưu luật") }),
  });
});

test("framework.gate-rules.sample", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec
    .getByRole("button", { name: t("Sửa"), exact: true })
    .first()
    .click();
  await sec.getByLabel(t("Kết quả mẫu")).fill('{"status":"GATE1","plan":{"summary":"3 files, risk HIGH"}}');
  await saveFrame(page, "framework.gate-rules.sample", { E3: sec.getByRole("status").getByText(t("Khớp")) });
});

test("framework.gate-rules.nomatch", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec
    .getByRole("button", { name: t("Sửa"), exact: true })
    .first()
    .click();
  await sec.getByLabel(t("Kết quả mẫu")).fill('{"status":"DONE"}');
  await saveFrame(page, "framework.gate-rules.nomatch", { E3: sec.getByRole("status").getByText(t("Không khớp")) });
});

test("framework.gate-rules.unnamed", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify([]) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec.getByRole("button", { name: t("+ Thêm luật") }).click();
  await sec.getByLabel(t("Nhãn hiện trên thẻ")).fill("Wait for approval");
  await sec.getByLabel(t("bằng"), { exact: true }).fill("GATE1");
  await sec.getByLabel(t("Tên nút {n}", { n: 1 })).fill("");
  await sec.getByLabel(t("Prompt của nút {n}", { n: 1 })).fill("approve {{runId}}");
  await saveFrame(page, "framework.gate-rules.unnamed", {
    E1: sec.getByLabel(t("Nhãn hiện trên thẻ")),
    E2: sec.getByRole("alert").getByText(t("Nút {n} chưa có tên.", { n: 1 })),
  });
});

test("framework.gate-rules.every", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec
    .getByRole("button", { name: t("Sửa"), exact: true })
    .nth(1)
    .click();
  await sec.getByRole("checkbox", { name: t("Áp dụng cho mọi repo có quy trình cùng tên") }).click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.gate-rules.every", { E4: confirm(page).getByText(/Sign off|only|this repo/i) });
});

test("framework.gate-rules.delete", async ({ page }) => {
  await open(page, { gateRules: JSON.stringify(gates) }, "Framework", "Luật gate của repo");
  const sec = page.getByRole("region", { name: t("Luật gate của repo") });
  await sec.getByRole("button", { name: t("Xoá luật {name}", { name: "Sign off the release" }) }).click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.gate-rules.delete", {
    E5: confirm(page).getByText(starts(t("Xoá luật {name}?", { name: "Sign off the release" }))),
  });
});

// ---- import, export, search, errors, leaving: H1 H3 A7 A8 A9

test("framework.export", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await page.getByRole("button", { name: t("Xuất…") }).click();
  const note = page.getByRole("status").getByText(t("Đã xuất ra {path}.", { path: "/x/iketerm-framework.json" }));
  await expect(note).toBeVisible();
  await saveFrame(page, "framework.export", { H3: note });
});

test("framework.import", async ({ page }) => {
  const bundle = { kind: "iketerm-framework", version: 1, framework: JSON.parse(fw((f) => (f.workflows = f.workflows.slice(0, 3)))), gateRules: [rule()] };
  await open(page, { importText: JSON.stringify(bundle) } as any, "Framework", "Quy trình");
  await page.getByRole("button", { name: t("Nhập…") }).click();
  const card = page.getByRole("region", { name: t("Nhập framework") });
  await expect(card).toBeVisible();
  await saveFrame(page, "framework.import", { H3: card.getByRole("button", { name: t("Thay toàn bộ") }) });
});

test("framework.search", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await page.getByPlaceholder(t("Tìm cài đặt")).fill("bug");
  const hit = page.getByRole("button", { name: /Bug fix, reproduction first/ });
  await expect(hit).toBeVisible();
  await saveFrame(page, "framework.search", { A8: hit });
});

test("framework.error", async ({ page }) => {
  await open(page, { frameworkSaveFails: "disk full" } as any, "Framework", "Role");
  await role(page).getByLabel(t("Chỉ dẫn")).fill("v2");
  await role(page)
    .getByRole("button", { name: t("Lưu role") })
    .click();
  const alert = page.getByRole("alert").filter({ hasText: /disk full/ });
  await expect(alert).toBeVisible();
  await saveFrame(page, "framework.error", { A7: alert.getByRole("button", { name: t("Đóng") }) });
});

test("framework.broken", async ({ page }) => {
  await open(page, { framework: "{ invalid json" }, "Framework");
  const note = page.getByText(
    t("framework.json bị hỏng nên không đọc được. Đã cất bản cũ ở {path}; Framework đang dùng bộ mẫu.", { path: "/data/framework.broken-1764500000.json" }),
  );
  await expect(note).toBeVisible();
  await saveFrame(page, "framework.broken", { H1: note });
});

test("framework.leave-guard", async ({ page }) => {
  await open(page, {}, "Framework", "Quy trình");
  await wf(page).getByLabel(t("Tên"), { exact: true }).fill("Feature delivery (edited)");
  await page
    .getByRole("button", { name: t("Quay lại"), exact: true })
    .first()
    .click();
  await expect(confirm(page)).toBeVisible();
  await page.waitForTimeout(300);
  await saveFrame(page, "framework.leave-guard", {
    A9: confirm(page).getByText(t("Bỏ thay đổi chưa lưu của {name}?", { name: "Feature delivery (edited)" })),
  });
});

// ---- the agent definition of a Role: I1–I6 (V2-6, IKE-346). The mock host holds the Roles and the definitions (e2e/mock.ts, `agentDefs` and `hostRoles`).

test.describe("agent definition", () => {
  // the time of the last availability change is shown in the machine's zone: the frames fix it
  test.use({ viewport: { width: 1360, height: 1700 }, timezoneId: "UTC" });

  /** What `framework_import` sends for a Role: the form the host holds when the Desktop's copy is equal (`hostImport`, src/lib/workflows.ts). */
  const sent = (id: string, over: Record<string, unknown> = {}) => {
    const r = SEED_ROLES.find((x) => x.id === id) as any;
    const own = {
      id: r.id,
      name: r.name,
      summary: r.summary,
      instruction: r.instruction,
      model: r.model || undefined,
      effort: r.effort || undefined,
      mcp: r.mcp,
      avoidMcp: r.avoidMcp,
      inputs: r.inputs,
      outputs: r.outputs,
      done: r.done,
      keys: r.keys,
      skills: r.skills,
      builtin: r.builtin,
    };
    return { ...Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined)), ...over };
  };
  const LIMITS = {
    runtime: "claude",
    ceiling: { modes: ["headless", "terminal"], model: "sonnet", permissionModes: ["plan"], allow: ["Read", "Grep"], deny: ["Bash(rm:*)"] },
    budget: { maxTurns: 20, maxBudgetUsd: 1.5, maxSeconds: 600 },
  };
  const rec = (id: string, over: Record<string, unknown> = {}) => ({
    role: id,
    version: 4,
    state: "draft",
    limits: LIMITS,
    notes: {},
    createdAt: "2026-12-18T09:00:00Z",
    updatedAt: "2026-12-18T09:00:00Z",
    ...over,
  });
  const live = (id: string, state: string, over: Record<string, unknown> = {}) =>
    rec(id, { state, decidedBy: "desktop", deciderId: "fp-1", decidedAt: "2026-12-19T08:30:00Z", ...over });
  const defs = (agents: any[], over: Fake = {}): Fake => ({ hostRoles: [sent("po"), sent("qa")], agentDefs: { agents }, ...over });
  const section = (page: Page) => page.getByRole("region", { name: t("Định nghĩa agent"), exact: true });

  test("framework.role.def", async ({ page }) => {
    await open(page, defs([rec("po", { notes: { memory: "Keep the backlog short." } })]), "Framework", "Role");
    const s = section(page);
    await expect(s.getByRole("button", { name: t("Cho Sẵn sàng"), exact: true })).toBeEnabled();
    await saveFrame(page, "framework.role.def", {
      I1: s.getByText(t("Khớp host"), { exact: true }),
      I2: page.getByRole("region", { name: t("Agent được phép"), exact: true }),
    });
  });

  test("framework.role.def.state", async ({ page }) => {
    await open(
      page,
      defs([], { agentDefs: undefined, agentDefsError: { code: "forbidden", message: "This Desktop is not accepted by the host yet." } }),
      "Framework",
      "Role",
    );
    const s = section(page);
    await expect(s.getByRole("alert")).toBeVisible();
    await saveFrame(page, "framework.role.def.state", { I1: s.getByRole("button", { name: t("Thử lại"), exact: true }) });
  });

  test("framework.role.def.notice", async ({ page }) => {
    await open(page, defs([live("po", "available")]), "Framework", "Role");
    const s = section(page);
    await s.getByLabel(t("Số lượt tối đa"), { exact: true }).fill("10");
    await expect(s.getByRole("status")).toBeVisible();
    await saveFrame(page, "framework.role.def.notice", { I2: s.getByRole("status") });
  });

  test("framework.role.def.moves", async ({ page }) => {
    await open(page, defs([live("po", "paused")]), "Framework", "Role");
    const s = section(page);
    await expect(s.getByRole("button", { name: t("Cho Sẵn sàng"), exact: true })).toBeEnabled();
    await saveFrame(page, "framework.role.def.moves", {
      I4: s.getByRole("button", { name: t("Cho Sẵn sàng"), exact: true }),
      I5: s.getByRole("button", { name: t("Chấm dứt"), exact: true }),
    });
  });

  test("framework.role.def.unused", async ({ page }) => {
    const notes = {
      systemPrompt: "Answer in short steps.",
      rules: [{ scope: "iketerm", name: "spec-writing" }],
      memory: "Keep the backlog short.",
      delegation: "",
      outputContract: "",
      evaluation: "",
    };
    await open(page, defs([rec("po", { notes })]), "Framework", "Role");
    const s = section(page);
    const trigger = s.getByRole("button", { name: new RegExp(`^${esc(t("Chưa dùng"))}`) });
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await saveFrame(page, "framework.role.def.unused", { I2: s.getByText(t("Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì."), { exact: true }) });
  });

  test("framework.role.def.elsewhere", async ({ page }) => {
    await open(page, defs([live("po", "available")]), "Framework", "Role");
    const s = section(page);
    await s.getByRole("button", { name: new RegExp(`^${esc(t("Chưa dùng"))}`) }).click();
    await s.getByLabel(t("Bộ nhớ"), { exact: true }).fill("Keep the backlog short.");
    // another window narrowed the turns and raised the version: the save meets `exists`, and the re-read shows the change
    await page.evaluate(() => {
      const a = (window as any).__fake.state.agentDefs.agents[0];
      Object.assign(a, { limits: { ...a.limits, budget: { ...a.limits.budget, maxTurns: 5 } }, version: 5 });
    });
    await s.getByRole("button", { name: t("Lưu định nghĩa"), exact: true }).click();
    await expect(s.getByText(t("Định nghĩa đã đổi ở nơi khác:"))).toBeVisible();
    await saveFrame(page, "framework.role.def.elsewhere", { I6: s.getByRole("button", { name: t("Dùng bản trên host"), exact: true }) });
  });

  test("framework.role.def.rows", async ({ page }) => {
    await open(page, defs([live("ghost-a", "available"), live("ghost-b", "paused")]), "Framework", "Role");
    const rows = page.getByRole("region", { name: t("Agent của Role không còn trong Desktop"), exact: true });
    await expect(rows.getByText(t("Role này không còn trong Desktop: ở đây chỉ dừng hoặc chấm dứt được.")).first()).toBeVisible();
    await saveFrame(page, "framework.role.def.rows", { I5: rows.getByRole("button", { name: t("Chấm dứt"), exact: true }).first() });
  });

  test("framework.role.push", async ({ page }) => {
    await open(page, defs([rec("po")], { hostRoles: [sent("po", { instruction: "An older text of the Role." })] }), "Framework", "Role");
    const s = section(page);
    await expect(s.getByText(t("Khác host"), { exact: true })).toBeVisible();
    await saveFrame(page, "framework.role.push", { I3: s.getByRole("button", { name: t("Đưa lên host"), exact: true }) });
  });
});

// ---- the Đội, departments and uses of the host (V2-7, IKE-347). The mock host holds them (e2e/mock.ts: `teams`, `departments`, `uses`).
// Flow ids as in docs/design/manifest.js (J1 to J11).

test.describe("Đội, department and use", () => {
  test.use({ viewport: { width: 1360, height: 1700 }, timezoneId: "UTC" });

  const org = (over: Fake = {}): Fake => ({ ...(world({ library: (base as any).library, ...over }) as Fake) });
  const teamsR = (page: Page) => page.getByRole("region", { name: t("Đội"), exact: true });
  const deptsR = (page: Page) => page.getByRole("region", { name: t("Phòng ban"), exact: true });
  const usesR = (page: Page) => page.getByRole("region", { name: t("Cách dùng quy trình"), exact: true });
  const b = (page: Page, vi: string) => page.getByRole("button", { name: t(vi), exact: true });
  // a record is an article named by its own name; its buttons are inside it
  const rec = (r: ReturnType<typeof teamsR>, name: string) => r.getByRole("article", { name: new RegExp(name) }).first();
  const edit = (r: ReturnType<typeof teamsR>, name: string) =>
    rec(r, name)
      .getByRole("button", { name: t("Sửa"), exact: true })
      .click();

  test("framework.team", async ({ page }) => {
    const all = [AG.avail, AG.avail2, AG.paused, AG.draft, AG.terminated];
    await open(page, org({ teams: [team({ members: all, lead: AG.paused })] }), "Framework", "Đội và phòng ban");
    await expect(teamsR(page)).toContainText(t("Trưởng nhóm này chưa Sẵn sàng."));
    await saveFrame(page, "framework.team", { J2: teamsR(page), J4: deptsR(page) });
  });

  test("framework.team.form", async ({ page }) => {
    await open(page, org(), "Framework", "Đội và phòng ban");
    await edit(teamsR(page), "Đội Alpha");
    const members = page.getByRole("group", { name: t("Thành viên"), exact: true });
    await expect(members).toBeVisible();
    await saveFrame(page, "framework.team.form", { J3: members });
  });

  test("framework.team.confirm", async ({ page }) => {
    await open(page, org(), "Framework", "Đội và phòng ban");
    await rec(teamsR(page), "Đội Alpha")
      .getByRole("button", { name: t("Xoá"), exact: true })
      .click();
    await expect(confirm(page)).toBeVisible();
    await saveFrame(page, "framework.team.confirm", { J6: confirm(page) });
  });

  test("framework.team.unreadable", async ({ page }) => {
    await open(page, org({ orgUnreadable: { teams: [{ id: ID.team3, version: 5 }] } }), "Framework", "Đội và phòng ban");
    const row = teamsR(page).locator("li, [role='listitem'], tr, article").filter({ hasText: ID.team3 }).last();
    await expect(row).toBeVisible();
    await saveFrame(page, "framework.team.unreadable", { J2: row });
  });

  test("framework.team.state", async ({ page }) => {
    const e = { code: "forbidden", message: "This Desktop is not accepted by the host yet." };
    await open(page, org({ orgErrorAlways: { host_team_list: e, host_department_list: e } }), "Framework", "Đội và phòng ban");
    await expect(page.getByRole("alert")).toBeVisible();
    await saveFrame(page, "framework.team.state", { J1: b(page, "Thử lại") });
  });

  test("framework.team.items", async ({ page }) => {
    const rows = Array.from({ length: 26 }, (_, i) =>
      card(
        `wi-${String(i).padStart(4, "0")}`,
        i === 3 ? "done" : "todo",
        i === 3 ? { title: "Update the sidebar CSS", assigneeTarget: { kind: "team", id: ID.team } } : {},
      ),
    );
    await open(page, org({ viec: { cards: rows, listCut: { size: 1 } } }), "Framework", "Đội và phòng ban");
    await rec(teamsR(page), "Đội Alpha")
      .getByRole("button", { name: t("Việc đang giao"), exact: true })
      .click();
    await expect(page.getByText(t("Danh sách chưa đủ: mới đọc {n} Việc.", { n: 25 }))).toBeVisible();
    await saveFrame(page, "framework.team.items", { J8: b(page, "Đọc tiếp") });
  });

  test("framework.team.elsewhere", async ({ page }) => {
    await open(page, org(), "Framework", "Đội và phòng ban");
    await edit(teamsR(page), "Đội Alpha");
    await page.getByLabel(t("Tên"), { exact: true }).fill("Alpha squad");
    await page.evaluate((id) => {
      const x = (window as any).__fake.state.teams.find((r: any) => r.id === id);
      Object.assign(x, { description: "Changed on the host.", version: x.version + 1 });
    }, ID.team);
    await b(page, "Lưu").click();
    await expect(page.getByText(t("Đã đổi ở nơi khác:"))).toBeVisible();
    await saveFrame(page, "framework.team.elsewhere", { J5: b(page, "Dùng bản trên host") });
  });

  test("framework.use", async ({ page }) => {
    const uses = [ikeUse(), ikeUse({ id: ID.use3, workflow: "lost-workflow", team: undefined, folders: [PATH.web] }), repoUse()];
    await open(page, org({ uses, orgUnreadable: { uses: [{ id: "wu-00000000b009", version: 3 }] } }), "Framework", "Cách dùng quy trình");
    await expect(usesR(page)).toContainText(t("quy trình đã mất"));
    await saveFrame(page, "framework.use", { J9: usesR(page) });
  });

  test("framework.use.form", async ({ page }) => {
    await open(page, org(), "Framework", "Cách dùng quy trình");
    await b(page, "Cách dùng mới").click();
    await page
      .getByRole("group", { name: t("Loại cách dùng"), exact: true })
      .getByRole("button", { name: t("Quy trình của ikeTerm") })
      .click();
    await page.getByLabel(t("Thư mục {n}", { n: 1 }), { exact: true }).fill(PATH.app);
    await expect(page.getByLabel(t("Thư mục {n}", { n: 1 }), { exact: true })).toHaveValue(PATH.app);
    await saveFrame(page, "framework.use.form", { J10: b(page, "Chọn thư mục") });
  });

  test("framework.use.repo", async ({ page }) => {
    await open(page, org(), "Framework", "Cách dùng quy trình");
    await b(page, "Cách dùng mới").click();
    await page
      .getByRole("group", { name: t("Loại cách dùng"), exact: true })
      .getByRole("button", { name: t("Quy trình riêng của repo") })
      .click();
    const f = page.getByLabel(t("Tên file quy trình"), { exact: true });
    await f.fill("release.md");
    await saveFrame(page, "framework.use.repo", { J11: f });
  });

  test("framework.department", async ({ page }) => {
    await open(
      page,
      org({ departments: [dept({ lead: AG.draft }), dept({ id: ID.dept2, name: "Infrastructure", repos: [REPO.web] })] }),
      "Framework",
      "Đội và phòng ban",
    );
    await edit(deptsR(page), "Infrastructure");
    await expect(page.getByLabel(t("Người đứng đầu"), { exact: true })).toBeVisible();
    await saveFrame(page, "framework.department", { J4: page.getByLabel(t("Người đứng đầu"), { exact: true }) });
  });

  void agent;
});
