import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEED_ROLES, SEED_WORKFLOWS } from "../src/lib/frameworkSeed";
import { callsTo, installTauri, type Fake } from "./mock";
import { agents, scene } from "./design-agents";

// IKE-334: the Agents view in a small, a large and a zoomed window. The PM report: "responsive chưa ổn ở agent view" (narrow window, the Việc
// board, the detail page and the column dialogs, very wide and zoomed). No spec states a layout, so the checks are the sane contract: the page and the
// view never scroll sideways, a column or card never sits outside the window, text that is cut has an ellipsis or a title, and a dialog fits the
// window or scrolls inside itself so its last button is reachable. The smallest window is src-tauri/tauri.conf.json minWidth x minHeight.

const MIN = { width: 920, height: 560 }; // tauri.conf.json minWidth / minHeight
const SIZES = [
  { name: "min 920x560", ...MIN, scale: 100 },
  { name: "1280x800", width: 1280, height: 800, scale: 100 },
  { name: "1920x1080", width: 1920, height: 1080, scale: 100 },
  { name: "2560x1440", width: 2560, height: 1440, scale: 100 },
  { name: "min 920x560 at 125% interface size", ...MIN, scale: 125 }, // Cài đặt > Cỡ giao diện: the app's own zoom (src/lib/uiScale.ts)
];

const T0 = "2026-12-15T09:00:00Z";
const STATUSES = ["backlog", "todo", "doing", "review", "done", "cancelled"];
const WORD: Record<string, string> = { backlog: "Chờ xếp", todo: "Chưa giao", doing: "Đang làm", review: "Chờ duyệt", done: "Xong", cancelled: "Đã hủy" };
const MAIN = "/r/main-app-with-a-rather-long-repository-name";
const FOLDER = "/r/app";
const LONG = "Sửa lỗi bộ lọc ngày lệch múi giờ khi xuất báo cáo CSV cho khách hàng ở nhiều quốc gia khác nhau";
const NOSPACE = "VeryLongIdentifierWithoutAnySpaceThatCannotWrapNaturally_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789";

const workItem = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  key: `VIEC-${id.slice(3).toUpperCase()}`,
  type: "task",
  parent: null,
  title: LONG,
  description: LONG,
  criteria: "",
  status,
  rev: 1,
  priority: 0,
  labels: ["một-nhãn-rất-dài-không-có-khoảng-trắng", "bug"],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: MAIN,
  repoId: null,
  decidedBy: "desktop",
  deciderId: "d1",
  decidedAt: T0,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
const card = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  item: workItem(id, status, over),
  newest: null,
  linked: 0,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
});
const CARDS = [
  card("wi-a1", "backlog"),
  card("wi-a2", "todo", { title: NOSPACE }),
  card("wi-a3", "doing", { blocked: true, blockedReason: `${LONG} ${NOSPACE}` }),
  card("wi-a4", "review"),
  card("wi-a5", "done"),
  card("wi-a6", "cancelled"),
];
const set = () => STATUSES.map((status) => ({ status, name: WORD[status], shown: true }));
const fw = (extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, roles: SEED_ROLES, workflows: SEED_WORKFLOWS, bindings: [], ...extra });
const RULE = { perHour: 3, permissions: { allow: ["Read"], deny: [] }, limits: { maxSeconds: 600 } };
const armed = { repo: MAIN, status: "doing", workflow: "fix", prompt: LONG, rule: RULE, state: "armed" };
const colOf = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  role: null,
  statuses: [],
  handler: { kind: "none" },
  setStatus: "",
  auto: false,
  max: 2,
  ...over,
});
const OLD = [
  colOf("c1", "Đang làm cũ", {
    role: "doing",
    statuses: ["open"],
    handler: { kind: "workflow", choice: { source: "iketerm", id: "fix" }, stage: null },
    auto: true,
  }),
  colOf("c2", "Kiểm tra", { role: "review", handler: { kind: "prompt", text: LONG }, auto: true }),
  colOf("c3", "Xong cũ", { role: "done", setStatus: "closed" }),
  colOf("c4", "QA", { statuses: ["In QA"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true }),
  colOf("c5", "Chờ review", { role: "review" }),
];
const WORKFLOWS = [{ id: "fix", name: "fix", description: "", stages: 1, steps: 1, builtin: false }];

const view = (page: Page) => page.getByTestId("viec-view");
const region = (page: Page, name: string) => view(page).getByRole("region", { name, exact: true });

type Size = (typeof SIZES)[number];
const resize = async (page: Page, s: Size) => {
  await page.setViewportSize({ width: s.width, height: s.height });
  await page.addInitScript((n) => localStorage.setItem("iketerm.uiScale", String(n)), s.scale);
};

/** The Việc board of the repo `MAIN` with six shown columns, a column rule, the old set kept for the conversion. */
async function openViec(page: Page, s: Size, oldSet = false) {
  await resize(page, s);
  await installTauri(page, {
    columnRules: true,
    hostWorkflows: true,
    wfWorkflows: WORKFLOWS,
    mainWorktrees: { [FOLDER]: MAIN },
    rules: [armed],
    viec: { cards: CARDS },
    framework: fw({ ...(oldSet ? {} : { viecColumns: { [MAIN]: set() } }), boards: { [FOLDER]: OLD } }),
  } as Fake);
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
  });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: 15000 }).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(view(page)).toBeVisible({ timeout: 15000 });
  const trig = view(page).getByLabel("Repo của Việc");
  await expect(async () => {
    const opt = page.getByRole("option", { name: /main-app/ });
    if (!(await opt.isVisible())) {
      await page.keyboard.press("Escape");
      await trig.click();
    }
    await expect(opt).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  await page.getByRole("option", { name: /main-app/ }).click();
  await expect(region(page, "Chưa giao")).toBeVisible();
  // the six columns: Chờ xếp and Đã hủy are off until the toggles are on
  await view(page).getByRole("switch", { name: "Cột Chờ xếp" }).click();
  await view(page).getByRole("switch", { name: "Đã hủy", exact: true }).click();
  await expect(view(page).locator("[data-status]")).toHaveCount(6);
}

/**
 * What a sane layout never does, measured in the page: the document or `root` scrolls sideways; a key element lies outside the window; a text
 * that is cut (overflow hidden, no ellipsis, no title or label) loses words. Returns one line per fault.
 */
async function faults(page: Page, root: Locator, keys: string, doc = true): Promise<string[]> {
  return root.evaluate(
    (el, [keySel, doc]) => {
      const out: string[] = [];
      const de = document.documentElement;
      const W = window.innerWidth;
      if (doc && de.scrollWidth > W + 1) out.push(`document scrolls sideways: scrollWidth ${de.scrollWidth} > window ${W}`);
      if (doc && document.body.scrollWidth > W + 1) out.push(`body scrolls sideways: scrollWidth ${document.body.scrollWidth} > window ${W}`);
      if (el.scrollWidth > el.clientWidth + 1) out.push(`root scrolls sideways: scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
      const name = (e: Element) =>
        `${e.tagName.toLowerCase()}[${e.getAttribute("data-testid") ?? e.getAttribute("aria-label") ?? e.getAttribute("role") ?? ""}].${(e.getAttribute("class") ?? "").slice(0, 60)}`;
      el.querySelectorAll(keySel).forEach((k) => {
        const r = k.getBoundingClientRect();
        if (r.width === 0) return;
        if (r.left < -1 || r.right > W + 1) out.push(`${name(k)} outside window: x ${Math.round(r.left)}..${Math.round(r.right)} of ${W}`);
      });
      el.querySelectorAll("*").forEach((e) => {
        const cs = getComputedStyle(e);
        if (e.closest("[data-pane-header]") || !e.checkVisibility() || e.scrollWidth <= e.clientWidth + 1 || e.clientWidth <= 2) return; // sr-only text is 1px wide on purpose
        if (!["hidden", "clip"].includes(cs.overflowX)) return;
        if (cs.textOverflow === "ellipsis" || e.getAttribute("title") || e.getAttribute("aria-label")) return;
        if (!(e.textContent ?? "").trim()) return;
        out.push(
          `${name(e)} cuts text without ellipsis or title: scrollWidth ${e.scrollWidth} > clientWidth ${e.clientWidth} ("${(e.textContent ?? "").trim().slice(0, 30)}")`,
        );
      });
      return out;
    },
    [keys, doc] as const,
  );
}

/** A dialog fits the window or scrolls inside itself: no sideways scroll, and its own last button can be brought into view. */
async function dialogFaults(page: Page, dialog: Locator, last: Locator): Promise<string[]> {
  const out = await faults(page, dialog, '[role="dialog"] button, [role="dialog"] input, [role="dialog"] textarea', false);
  const box = await dialog.boundingBox();
  const W = page.viewportSize()!.width;
  const H = page.viewportSize()!.height;
  if (!box) return [...out, "dialog has no box"];
  if (box.x < -1 || box.x + box.width > W + 1) out.push(`dialog outside window sideways: x ${Math.round(box.x)}..${Math.round(box.x + box.width)} of ${W}`);
  if (box.y < -1 || box.y + box.height > H + 1) out.push(`dialog taller than window: y ${Math.round(box.y)}..${Math.round(box.y + box.height)} of ${H}`);
  await last.scrollIntoViewIfNeeded();
  const b = await last.boundingBox();
  if (!b || b.y < 0 || b.y + b.height > H + 1 || b.x < 0 || b.x + b.width > W + 1)
    out.push(`last button "${await last.innerText()}" cannot be brought into the window: ${JSON.stringify(b)} in ${W}x${H}`);
  return out;
}

const COLS = '[data-testid="viec-card"], [role="region"][data-status]';

for (const s of SIZES) {
  test.describe(s.name, () => {
    test("the Việc board stays inside the window: no sideways scroll, columns and cards in view", async ({ page }) => {
      await openViec(page, s);
      expect(await faults(page, view(page), COLS)).toEqual([]);
    });

    test("the detail page of a Việc with long text stays inside the window", async ({ page }) => {
      await openViec(page, s);
      await page.getByRole("button", { name: "Thao tác của VIEC-A3", exact: true }).click();
      await page.getByRole("menuitem", { name: "Mở chi tiết" }).click();
      const detail = page.getByTestId("viec-detail");
      await expect(detail).toBeVisible();
      expect(await faults(page, detail, "[data-testid]", false)).toEqual([]);
    });

    test("the column editor dialog fits the window or scrolls, and Lưu stays reachable", async ({ page }) => {
      await openViec(page, s);
      await view(page).getByRole("button", { name: "Cột của repo…", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /^Cột của repo/ });
      await expect(dialog).toBeVisible();
      expect(await dialogFaults(page, dialog, dialog.getByRole("button", { name: "Lưu", exact: true }))).toEqual([]);
    });

    test("the column rule box fits the window or scrolls, and Lưu stays reachable", async ({ page }) => {
      await openViec(page, s);
      await region(page, "Đang làm")
        .getByRole("button", { name: /^Quy tắc của cột/ })
        .click();
      const box = page.getByRole("dialog", { name: /^Quy tắc của cột Đang làm/ });
      await expect(box).toBeVisible();
      expect(await dialogFaults(page, box, box.getByRole("button", { name: "Lưu", exact: true }))).toEqual([]);
    });

    test("the conversion dialog fits the window or scrolls, and Xác nhận chuyển stays reachable", async ({ page }) => {
      await openViec(page, s, true); // no column set of the repo yet: the sample set and the offer to convert the old one
      await view(page).getByTestId("viec-convert-offer").getByRole("button", { name: "Chuyển bộ cột cũ…" }).click();
      const dialog = page.getByRole("dialog", { name: /^Chuyển bộ cột cũ/ });
      await expect(dialog).toBeVisible();
      expect(await dialogFaults(page, dialog, dialog.getByRole("button", { name: "Xác nhận chuyển" }))).toEqual([]);
    });

    test("the old agent board stays inside the window", async ({ page }) => {
      await resize(page, s);
      await scene(page, { jobs: null });
      await agents(page);
      expect(await faults(page, page.locator("main"), '[data-testid="agent-card"], [role="region"]')).toEqual([]);
    });
  });
}

// ---------- the columns wrap into rows: a board stuck in one column or running past the window has no sideways scroll but is still broken ----------

const NAMES6 = STATUSES.map((st) => WORD[st]);
/** The boxes of `regions` in their DOM order. */
const boxes = async (regions: Locator) => {
  const all = await regions.all();
  return Promise.all(all.map(async (r) => (await r.boundingBox())!));
};
/** One row at a wide window: all columns share one top. Row by row at a medium one: sorted by top then left, the order is the set's order. */
async function expectRows(regions: Locator, size: Size) {
  await expect(regions).toHaveCount(6);
  const b = await boxes(regions);
  if (size.width >= 2560) expect(new Set(b.map((x) => Math.round(x.y))).size, `tops ${b.map((x) => Math.round(x.y))}`).toBe(1);
  const visual = b.map((x, i) => ({ i, x: x.x, y: Math.round(x.y) })).sort((p, q) => p.y - q.y || p.x - q.x);
  expect(visual.map((v) => v.i)).toEqual([0, 1, 2, 3, 4, 5]);
}
for (const s of SIZES.filter((z) => z.scale === 100 && z.width !== 1920 && z.height !== 560)) {
  test.describe(`rows of columns at ${s.name}`, () => {
    test("the six Việc columns sit in one row at a very wide window and in set order row by row at a medium one", async ({ page }) => {
      await openViec(page, s);
      await expectRows(view(page).locator("[data-status]"), s);
      const names = await view(page)
        .locator("[data-status]")
        .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
      expect(names).toEqual(NAMES6);
    });

    test("the six columns of the old ticket board (a repo without a Việc host) sit in one row at a very wide window and in order row by row at a medium one", async ({
      page,
    }) => {
      await resize(page, s);
      const cols = STATUSES.map((st) => colOf(`c-${st}`, WORD[st], { role: null }));
      await installTauri(page, {
        exec: { "git remote get-url": "git@github.com:o/r.git", "issue list": [] },
        framework: fw({ boards: { [FOLDER]: cols } }),
      } as Fake);
      await page.addInitScript(() => {
        localStorage.setItem("iketerm.agentsLayout", "tasks");
        localStorage.setItem("iketerm.tasksLayout", "board");
      });
      await page.goto("/");
      await expect.poll(async () => (await callsTo(page, "pty_spawn")).length, { timeout: 15000 }).toBeGreaterThan(0);
      await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
      const board = page.getByRole("region", { name: "Bảng việc" });
      await expect(board).toBeVisible({ timeout: 15000 });
      const regions = board.locator("[data-column]");
      await expectRows(regions, s);
      expect(await faults(page, board, "[data-column]")).toEqual([]);
    });
  });
}
