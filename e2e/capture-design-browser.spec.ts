import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, setFake } from "./mock";
import { bootApp, saveFrame, t } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the Browser module (docs/design/manifest.js) from mock data only; a frame is saved only
 * when the control of every flow it is listed for is on the screen.
 * Run: `CAPTURE=1 rtk proxy npx playwright test capture-design-browser --workers=1 --timeout=20000 > /tmp/br.out 2>&1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const br = (page: Page) => page.getByRole("complementary", { name: "Browser" });
const preview = (page: Page) => page.getByRole("complementary", { name: "ikePreview" });
const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const tab = (page: Page) => page.getByRole("tab");
const input = (page: Page) => page.getByRole("textbox", { name: t("Địa chỉ") });

// A: Address bar
test("browser.address-bar", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "localhost:5173", title: "My App" }], active: "t1" }));
  });
  await bootApp(page, { agents: { 9000: { status: "idle", sessionId: "s1", name: null } } } as any);
  const panel = br(page);
  await expect(panel).toBeVisible();
  await saveFrame(page, "browser.address-bar", {
    A1: input(page),
    A2: input(page),
    B1: btn(page, t("Lùi")),
    B2: btn(page, t("Tiến")),
    B3: btn(page, t("Tải lại")),
    B4: page.getByRole("button", { name: "DevTools", exact: true }),
    C1: btn(page, t("Tab trình duyệt mới")),
  });
});

// D: Dev ports
test("browser.dev-ports", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
  });
  await bootApp(page, {
    agents: { 9000: { status: "busy", sessionId: "s1", name: null } },
    shellInfo: { 9000: { cwd: "/r/app", command: "npm run dev" } },
  } as any);
  const panel = br(page);
  await expect(panel.getByRole("button", { name: /:5173/ })).toBeVisible({ timeout: 3000 });
  await saveFrame(page, "browser.dev-ports", {
    A3: panel.getByRole("button", { name: /:5173/ }),
    D1: panel.getByRole("button", { name: /:5173/ }),
    // the tooltip is the button's own title (a native tooltip, not drawn in a frame): it names the command and the port
    D2: panel.getByTitle(/localhost:5173/),
  });
});

// C: Tab management and C4: Title update
test("browser.tabs", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem(
      "iketerm.browserTabs",
      JSON.stringify({
        tabs: [
          { id: "t1", url: "localhost:5173", title: "App" },
          { id: "t2", url: "localhost:3000", title: "API" },
        ],
        active: "t1",
      }),
    );
  });
  await bootApp(page);
  const panel = br(page);
  await expect(tab(page)).toHaveCount(2);
  // Close button is last button in the second tab
  const tab2CloseBtn = page.getByRole("button", { name: /^Close tab API/ });
  await saveFrame(page, "browser.tabs", {
    C1: btn(page, t("Tab trình duyệt mới")),
    C2: tab(page).nth(0),
    C3: tab2CloseBtn,
    C4: tab(page).nth(0).getByText("App", { exact: true }),
  });
});

// A4: Dangerous URL error, E4: Network error
test("browser.error-url", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
  });
  await bootApp(page);
  const panel = br(page);
  const addr = input(page);
  await addr.fill("javascript:alert(1)");
  await addr.press("Enter");
  await expect(panel.getByRole("alert")).toBeVisible({ timeout: 2000 });
  await saveFrame(page, "browser.error-url", {
    A4: panel.getByRole("alert"),
    E4: panel.getByRole("alert"),
  });
});

// E2: Crash notification
test("browser.crash-note", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
  });
  await bootApp(page, { browserCrash: ["t1", "http://localhost:5173/"] } as any);
  const panel = br(page);
  await expect(panel.getByRole("alert")).toContainText("localhost:5173");
  await saveFrame(page, "browser.crash-note", {
    E1: panel.getByRole("alert"),
    E2: panel.getByRole("alert"),
  });
});

// O3: Close browser
test("browser.close", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
  });
  await bootApp(page);
  const panel = br(page);
  await expect(panel).toBeVisible();
  await saveFrame(page, "browser.close", {
    O3: btn(page, t("Đóng trình duyệt")),
  });
});

// F: Preview panel - opening files and tabs
test("browser.preview-empty", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [], active: null }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p).toBeVisible();
  // The empty message is in Vietnamese from the app, but the panel exists
  await saveFrame(page, "browser.preview-empty", {
    F6: p.getByLabel("ikePreview"),
  });
});

// F4: Select tab, with two preview tabs open
test("browser.preview-tabs", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem(
      "iketerm.previewTabs",
      JSON.stringify({
        tabs: [
          { id: "p1", path: "/r/app/README.md", line: null },
          { id: "p2", path: "/r/app/app.ts", line: null },
        ],
        active: "p1",
      }),
    );
  });
  await bootApp(page);
  const p = preview(page);
  await expect(tab(page).nth(0)).toContainText("README.md");
  // Close button for second tab
  const tab2Close = page.getByRole("button", { name: /^Close tab app.ts/ });
  await saveFrame(page, "browser.preview-tabs", {
    F3: tab(page).nth(1),
    F4: tab(page).nth(0),
    F5: tab2Close,
  });
});

// G: Preview text views
// G1: Markdown
test("browser.preview-markdown", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("Tạo lại flow")).toBeVisible();
  await saveFrame(page, "browser.preview-markdown", {
    G1: p.getByText("Tạo lại flow"),
    L1: p.getByText(t("đang theo dõi")),
  });
});

// G2: Code
test("browser.preview-code", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/app.ts", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("const line1")).toBeVisible();
  await saveFrame(page, "browser.preview-code", {
    G2: p.getByText("const line1"),
    L1: p.getByText(t("đang theo dõi")),
  });
});

// G3-G4: JSON tree vs source
test("browser.preview-json-tree", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/package.json", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("iketerm")).toBeVisible();
  await saveFrame(page, "browser.preview-json-tree", {
    G3: p.getByText("iketerm"),
  });
});

test("browser.preview-json-source", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/package.json", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("iketerm")).toBeVisible();
  // Click the second mode (source)
  const modes = p.locator('[role="group"]');
  if (await modes.isVisible()) {
    await modes.getByRole("button").last().click();
  }
  await saveFrame(page, "browser.preview-json-source", {
    G4: p.getByText(/"name":\s*"iketerm"/),
  });
});

// G5-G6: CSV table vs source
test("browser.preview-csv-table", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/data.csv", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("nebula")).toBeVisible();
  await saveFrame(page, "browser.preview-csv-table", {
    G5: p.getByText("nebula"),
  });
});

test("browser.preview-csv-source", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/data.csv", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("nebula")).toBeVisible();
  const modes = p.locator('[role="group"]');
  if (await modes.isVisible()) {
    await modes.getByRole("button").last().click();
  }
  await saveFrame(page, "browser.preview-csv-source", {
    G6: p.getByText("repo,tokens"),
  });
});

// G7: HTML
test("browser.preview-html", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/report.html", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  // The HTML view shows the rendered HTML content, check for the main content area
  await expect(p.locator("[data-testid='preview-body']")).toBeVisible();
  await saveFrame(page, "browser.preview-html", {
    G7: p.locator("[data-testid='preview-body']"),
  });
});

// G8-G9: Diff unified vs side-by-side
test("browser.preview-diff-unified", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/changes.patch", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  const line = (text: string) => p.getByText(text, { exact: true });
  await expect(line("+new line")).toBeVisible();
  await saveFrame(page, "browser.preview-diff-unified", {
    G8: line("+new line"),
    K1: line("--- a/x.ts"),
    K2: line("@@ -10,3 +10,4 @@"),
    K3: line("+new line"),
    K4: line("-old line"),
  });
});

test("browser.preview-diff-sidebyside", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/changes.patch", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText("+new line", { exact: true })).toBeVisible();
  await p.getByText(t("Gộp"), { exact: true }).click();
  await page.getByText(t("Hai cột"), { exact: true }).click();
  await expect(p.locator("table")).toBeVisible();
  await saveFrame(page, "browser.preview-diff-sidebyside", {
    G9: p.locator("table"),
  });
});

// H: Image views
test("browser.preview-image", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/chart.png", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByRole("img")).toBeVisible();
  await saveFrame(page, "browser.preview-image", {
    H1: p.getByRole("img"),
    H2: p.getByRole("button", { name: "100%" }),
    H3: p.getByRole("button", { name: t("Phóng to") }),
    H4: p.getByRole("button", { name: t("Thu nhỏ") }),
    H5: p.getByRole("img"),
  });
});

// I: PDF views
test("browser.preview-pdf", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/report.pdf", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  const pages = p.getByLabel(t("Trang"), { exact: true });
  await expect(pages).toBeVisible({ timeout: 8000 });
  const first = p.getByRole("button", { name: t("Trang {n}", { n: 1 }) });
  await expect(first).toBeVisible();
  await saveFrame(page, "browser.preview-pdf", {
    I1: pages,
    I2: first,
  });
});

// J: Log views
test("browser.preview-log-tail", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/app.log", line: null }], active: "p1" }));
  });
  await bootApp(page, { previewLog: "INFO start\nWARN slow disk\nERROR boom\n" } as any);
  const p = preview(page);
  await expect(p.getByText("ERROR boom")).toBeVisible();
  await saveFrame(page, "browser.preview-log-tail", {
    J1: p.getByText("ERROR boom"),
    J3: p.getByText("WARN slow disk"),
    L1: p.getByText(t("đang theo dõi")),
  });
});

test("browser.preview-log-head", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/app.log", line: null }], active: "p1" }));
  });
  await bootApp(page, { previewLog: "INFO start\nERROR boom\n" } as any);
  const p = preview(page);
  await expect(p.getByText("INFO start")).toBeVisible();
  const modes = p.locator('[role="group"]');
  if (await modes.isVisible()) {
    await modes.getByRole("button").last().click();
  }
  await saveFrame(page, "browser.preview-log-head", {
    J2: p.getByText("INFO start"),
  });
});

// L3: File change and reload
test("browser.preview-file-changed", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/app.log", line: null }], active: "p1" }));
  });
  await bootApp(page, { previewLog: "OLD content\n", previewModified: 1 } as any);
  const p = preview(page);
  await expect(p.getByText("OLD content")).toBeVisible();
  // Simulate file change
  await setFake(page, { previewLog: "NEW content\n", previewModified: 2 } as any);
  // The file would be reloaded automatically on next poll
  await expect.poll(async () => (await p.getByText("NEW content").isVisible()).valueOf(), { timeout: 3000 }).toBeTruthy();
  await saveFrame(page, "browser.preview-file-changed", {
    L2: p.getByText(t("đang theo dõi")),
    L3: p.getByText("NEW content"),
  });
});

// N: Large file handling
test("browser.preview-truncated", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/large.log", line: null }], active: "p1" }));
  });
  await bootApp(page, { previewLog: "Line 1\nLine 2\n", previewTruncated: true } as any);
  const p = preview(page);
  await expect(p.getByText(t("chỉ hiện 2 MB đầu"))).toBeVisible();
  await saveFrame(page, "browser.preview-truncated", {
    N2: p.getByText(t("chỉ hiện 2 MB đầu")),
  });
});

// N1-N3: Binary file (using unknown extension)
test("browser.preview-binary", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/data.bin", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p.getByText(t("Nhị phân"))).toBeVisible();
  await saveFrame(page, "browser.preview-binary", {
    N1: p.getByText(t("Nhị phân")),
    N3: p.getByText(t("Nhị phân")),
  });
});

// M1: Open with menu
test("browser.preview-open-with", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  const openBtn = p.getByRole("button", { name: t("Mở bằng…") });
  await openBtn.click();
  await expect(page.getByRole("menuitem").first()).toBeVisible({ timeout: 2000 });
  await saveFrame(page, "browser.preview-open-with", {
    M1: page.getByRole("menuitem").first(),
  });
});

// M3: Reveal in Finder/file manager
test("browser.preview-reveal", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  const revealBtn = p.getByRole("button", { name: /Hiện|Show/ });
  await expect(revealBtn).toBeVisible();
  await saveFrame(page, "browser.preview-reveal", {
    M3: revealBtn,
  });
});

// O4: Close preview
test("browser.preview-close", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const p = preview(page);
  await expect(p).toBeVisible();
  await saveFrame(page, "browser.preview-close", {
    O4: btn(page, t("Đóng ikePreview")),
  });
});

// Both panels visible (for O1-O2 resize separators)
test("browser-preview-layout", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("iketerm.browserOpen", "1");
    localStorage.setItem("iketerm.browserTabs", JSON.stringify({ tabs: [{ id: "t1", url: "", title: "" }], active: "t1" }));
    localStorage.setItem("iketerm.previewOpen", "1");
    localStorage.setItem("iketerm.previewTabs", JSON.stringify({ tabs: [{ id: "p1", path: "/r/app/README.md", line: null }], active: "p1" }));
  });
  await bootApp(page);
  const browser = br(page);
  const previewPanel = preview(page);
  await expect(browser).toBeVisible();
  await expect(previewPanel).toBeVisible();
  await saveFrame(page, "browser.layout", {
    O1: browser.getByRole("separator", { name: t("Đổi độ rộng panel trình duyệt") }),
    O2: previewPanel.getByRole("separator", { name: t("Đổi độ rộng ikePreview") }),
    O3: btn(page, t("Đóng trình duyệt")),
    O4: btn(page, t("Đóng ikePreview")),
  });
});
