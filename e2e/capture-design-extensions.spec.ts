import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";
import { english, saveFrame } from "./design-frame";
import { en } from "../src/lib/en";

/** The English of a Vietnamese label: the frames are in English. */
const t = (vi: string, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), en[vi] ?? vi);

/**
 * Not a test: IKE-238. Saves the frames of FRD 11, Extensions (docs/design/manifest.js), from mock data only: the extensions,
 * plugins, marketplaces and MCP servers are made up, and no `claude` command runs (the mock answers each one). A frame is saved only
 * when the control of every requirement it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-extensions --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const manifest = (version: string, permissions: Record<string, unknown>) => ({
  schema: 1,
  id: "acme.release",
  name: "Release flow",
  version,
  description: "Ship with QA.",
  contributes: { workflows: ["workflows/a.json"] },
  permissions,
});
const bundle = { version: 2, workflow: { id: "wf-a", name: "Release", stages: [] }, roles: [{ id: "r1" }] };
const installed = {
  id: "acme.release",
  name: "Release flow",
  version: "1.0.0",
  description: "Ship with QA.",
  source: "/ext/acme",
  permissions: { level: "edit", commands: [], network: [], env: [] },
  workflows: ["wf-a"],
  roles: ["r1"],
  on: [],
  panels: [],
  installedAt: "2026-12-06T10:00:00Z",
};
const pluginManifest = {
  schema: 1,
  id: "acme.tracker",
  name: "Tracker flow",
  version: "2.0.0",
  contributes: {
    workflows: ["w.json"],
    mcp: [{ name: "tracker", type: "http", url: "https://mcp.example.com/v1", headers: { Authorization: "Bearer ${TRACKER_TOKEN}" } }],
    reactions: { module: "r.wasm", on: ["wfrun.done", "wfrun.gate"] },
    panels: [{ id: "status", title: "Tracker", places: ["run", "tab"] }],
  },
  permissions: { level: "read", commands: [], network: ["mcp.example.com"], env: ["TRACKER_TOKEN"], actions: ["run"] },
};
const extPackages = {
  "/ext/acme": { manifest: manifest("1.0.0", { level: "edit", commands: [], network: [], env: [] }), bundles: [bundle] },
  "/clones/acme.git": { manifest: manifest("1.1.0", { level: "run", commands: ["Bash(npm test)"], network: [], env: [] }), bundles: [bundle] },
  "/plugins/tracker": { manifest: pluginManifest, bundles: [{ version: 2, workflow: { id: "w", name: "Track", stages: [] }, roles: [] }], module: "AGFzbQ==" },
};
const plugins = {
  "^claude plugin list --json --available$": {
    installed: [
      { id: "ponytail@ponytail", version: "4.10.0", enabled: true },
      { id: "warp@claude-code-warp", version: "2.4.0", enabled: false },
      { id: "easel@builtin", version: "unknown", scope: "user", enabled: true },
    ],
    available: [
      { pluginId: "ponytail@ponytail", name: "ponytail", description: "Lazy", marketplaceName: "ponytail", installCount: 900 },
      { pluginId: "figma@m", name: "figma", description: "Design to code", marketplaceName: "m", installCount: 100 },
      { pluginId: "slack@m", name: "slack", description: "Chat", marketplaceName: "m", installCount: 5 },
    ],
  },
  "^claude plugin details ponytail@ponytail$":
    "ponytail 4.10.0\n  Description: Lazy\n  Source: ponytail@ponytail\n\nComponent inventory\n  Skills (6)   a, b\n  Agents (0)\n  Hooks (3)    SessionStart\n  MCP servers (0)\n  LSP servers (0)\n\nProjected token cost\n  Always-on:  ~985  tok  added to every session\n",
  "^claude plugin install --scope user figma@m --json$":
    '{"command":"install","outcome":"failed","message":"needs approval","shownCommand":{"kind":"command","pluginId":"figma@m","command":"npm i -g figma-x","sha256":"ab12"}}',
  "^claude plugin marketplace list --json$": [{ name: "ponytail", source: "github", repo: "D/ponytail", installLocation: "/x" }],
  "^claude mcp list$": [
    "Checking MCP server health…",
    "",
    "claude.ai Slack: https://mcp.slack.com/mcp - ! Needs authentication",
    "sentry: https://mcp.sentry.dev/mcp - ✔ Connected",
    "db: node db.js - ✘ Failed to connect",
    "plugin:context7:context7: npx -y @upstash/context7-mcp - ✔ Connected",
  ].join("\n"),
};
const fake = { hosts: [{ id: "h1", name: "Build box", destination: "dev@build.example.com" }], extPackages, exec: plugins, mcpUser: ["sentry", "db"] } as any;

async function boot(page: Page, over: Fake = {}) {
  await english(page);
  await installTauri(page, { ...fake, ...over } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
/** Settings › Integrations, on a tab. */
async function hub(page: Page, tab: string, over: Fake = {}) {
  await boot(page, over);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: t("Tích hợp"), exact: true }).click();
  await page.getByRole("button", { name: t(tab), exact: true }).click();
  await page.waitForTimeout(500);
}
const row = (page: Page, text: string) => page.locator("[data-setting-row]").filter({ hasText: text }).first();
const confirm = (page: Page) => page.locator("[data-confirm]");
const read = async (page: Page, source: string) => {
  await page.getByLabel(t("Nguồn phần mở rộng")).fill(source);
  await page.getByRole("button", { name: t("Đọc"), exact: true }).click();
};

test("extensions.list.empty", async ({ page }) => {
  await hub(page, "Phần mở rộng");
  await saveFrame(page, "extensions.list.empty", { "FR-X2": page.getByText(t("Chưa có phần mở rộng nào.")) });
});

test("extensions.list.installed", async ({ page }) => {
  await hub(page, "Phần mở rộng", { extensions: { local: [installed] } } as any);
  await saveFrame(page, "extensions.list.installed", { "FR-X2": page.getByTestId("ext-acme.release") });
});

test("extensions.review.install", async ({ page }) => {
  await hub(page, "Phần mở rộng");
  await read(page, "/ext/acme");
  const review = page.getByRole("dialog");
  await expect(review.getByTestId("ext-permissions")).toBeVisible();
  await saveFrame(page, "extensions.review.install", { "FR-X1": review.getByTestId("ext-permissions") });
});

test("extensions.review.error", async ({ page }) => {
  await hub(page, "Phần mở rộng");
  await read(page, "/nothing");
  await saveFrame(page, "extensions.review.error", { "FR-X1": page.getByText("/nothing: no iketerm-extension.json") });
});

test("extensions.review.update", async ({ page }) => {
  await hub(page, "Phần mở rộng", { extensions: { local: [installed] } } as any);
  await read(page, "https://example.com/acme.git");
  const review = page.getByRole("dialog");
  await expect(review.locator("[data-wider]").first()).toBeVisible();
  await saveFrame(page, "extensions.review.update", { "FR-X1": review.locator("[data-wider]").first() });
});

test("extensions.review.plugin", async ({ page }) => {
  await hub(page, "Phần mở rộng", { extPlugins: [{ id: "tracker@acme", version: "2.0.0", path: "/plugins/tracker" }] } as any);
  await row(page, "tracker@acme 2.0.0")
    .getByRole("button", { name: t("Xem và cài") })
    .click();
  const review = page.getByRole("dialog");
  await saveFrame(page, "extensions.review.plugin", { "FR-X1": review.getByTestId("ext-mcp"), "FR-X3": review.getByTestId("ext-panels") });
});

test("extensions.remove-confirm", async ({ page }) => {
  await hub(page, "Phần mở rộng", { extensions: { local: [installed] } } as any);
  await page.getByRole("button", { name: t("Gỡ"), exact: true }).click();
  await saveFrame(page, "extensions.remove-confirm", { "FR-X2": confirm(page).getByRole("button", { name: t("Gỡ") }) });
});

test("extensions.plugins.installed", async ({ page }) => {
  await hub(page, "Plugin");
  await expect(row(page, "ponytail@ponytail")).toContainText("985");
  await saveFrame(page, "extensions.plugins.installed", { "FR-X4": row(page, "ponytail@ponytail") });
});

test("extensions.plugins.available", async ({ page }) => {
  await hub(page, "Plugin");
  await page.getByRole("button", { name: /^Available|^Có sẵn/ }).click();
  await saveFrame(page, "extensions.plugins.available", { "FR-X4": row(page, "figma") });
});

test("extensions.plugins.uninstall-confirm", async ({ page }) => {
  await hub(page, "Plugin");
  await row(page, "ponytail@ponytail")
    .getByRole("button", { name: t("Gỡ") })
    .click();
  await expect(confirm(page)).toContainText("claude plugin uninstall --scope user ponytail@ponytail");
  await saveFrame(page, "extensions.plugins.uninstall-confirm", { "FR-X4": row(page, "warp@claude-code-warp"), "FR-X5": confirm(page) });
});

test("extensions.plugins.accept-command", async ({ page }) => {
  await hub(page, "Plugin");
  await page.getByRole("button", { name: /^Available|^Có sẵn/ }).click();
  await row(page, "figma")
    .getByRole("button", { name: t("Cài"), exact: true })
    .click();
  await confirm(page)
    .getByRole("button", { name: t("Cài"), exact: true })
    .click();
  await expect(confirm(page)).toContainText("npm i -g figma-x");
  await saveFrame(page, "extensions.plugins.accept-command", { "FR-X5": confirm(page).getByRole("button", { name: t("Chấp nhận và cài") }) });
});

test("extensions.marketplace.list", async ({ page }) => {
  await hub(page, "Marketplace");
  await expect(row(page, "D/ponytail")).toContainText("1 plugin");
  await saveFrame(page, "extensions.marketplace.list", { "FR-X4": row(page, "D/ponytail") });
});

test("extensions.marketplace.add-confirm", async ({ page }) => {
  await hub(page, "Marketplace");
  await page.getByLabel(t("Nguồn marketplace")).fill("owner/repo");
  await page.getByRole("button", { name: t("Thêm"), exact: true }).click();
  await expect(confirm(page)).toContainText("claude plugin marketplace add --scope user owner/repo --json");
  await saveFrame(page, "extensions.marketplace.add-confirm", { "FR-X5": confirm(page) });
});

test("extensions.marketplace.remove-confirm", async ({ page }) => {
  await hub(page, "Marketplace");
  await row(page, "D/ponytail")
    .getByRole("button", { name: t("Xóa") })
    .click();
  await expect(confirm(page)).toContainText("ponytail@ponytail");
  await saveFrame(page, "extensions.marketplace.remove-confirm", { "FR-X4": confirm(page), "FR-X5": confirm(page).getByRole("button", { name: t("Hủy") }) });
});

test("extensions.mcp.list", async ({ page }) => {
  await hub(page, "MCP");
  await expect(row(page, "sentry")).toContainText(t("Đã kết nối"));
  await saveFrame(page, "extensions.mcp.list", { "FR-X4": row(page, "plugin:context7") });
});

test("extensions.mcp.add-confirm", async ({ page }) => {
  await hub(page, "MCP");
  await page.getByRole("button", { name: "stdio", exact: true }).click();
  await page.getByLabel(t("Tên"), { exact: true }).fill("files");
  await page.getByLabel(t("Lệnh"), { exact: true }).fill("npx -y @mcp/files /tmp");
  await page.getByLabel(t("Biến môi trường (KEY=value, mỗi dòng một cái)")).fill("TOKEN=example-value");
  await page.getByRole("button", { name: t("Thêm"), exact: true }).click();
  await expect(confirm(page)).toContainText("--env=TOKEN=•••");
  await saveFrame(page, "extensions.mcp.add-confirm", { "FR-X4": confirm(page), "FR-X5": confirm(page).getByRole("button", { name: t("Thêm") }) });
});

test("extensions.tracker", async ({ page }) => {
  await boot(page);
  await page
    .getByRole("button", { name: t("Cài đặt"), exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: t("Tích hợp"), exact: true }).click();
  await page.waitForTimeout(500);
  await saveFrame(page, "extensions.tracker", { "FR-X4": page.getByRole("heading", { name: t("Sắp có"), exact: true }) });
});

const ext = {
  ...installed,
  workflows: ["wf-ext"],
  on: ["wfrun.done"],
  permissions: { level: "read", commands: [], network: [], env: [] },
  panels: [
    { id: "status", title: "Release status", places: ["run", "tab"] },
    { id: "card", title: "Card only", places: ["tab"] },
  ],
};
const run = {
  id: "wr-1",
  workflowId: "wf-ext",
  name: "Release",
  taskId: "tk-1",
  state: "running",
  ticket: "",
  createdAt: "2026-12-06T10:00:00Z",
  decidedBy: "desktop",
  trace: {},
  stages: [],
};
const panels = {
  "acme.release/status": {
    type: "stack",
    children: [
      { type: "text", text: "Ready to ship" },
      {
        type: "table",
        columns: ["Step", "Result"],
        rows: [
          ["build", "ok"],
          ["tests", "ok"],
        ],
      },
      { type: "button", label: "Ship it", action: "ship" },
    ],
  },
  "acme.release/card": { type: "list", items: ["one", "two"] },
  "far.notes/far": { type: "text", text: "From a remote host" },
};
const withPanels = {
  hostWorkflows: true,
  wfWorkflows: [{ id: "wf-ext", name: "Release", description: "", stages: 1, steps: 1, builtin: false, extension: "acme.release" }],
  wfRuns: [run],
  extensions: { local: [ext], h1: [{ ...ext, id: "far.notes", name: "Far notes", workflows: [], panels: [{ id: "far", title: "Remote", places: ["tab"] }] }] },
  remote: { h1: { workflows: [], runs: [], gates: [] } },
  extPanels: panels,
} as any;

test("extensions.panel.run", async ({ page }) => {
  await boot(page, withPanels);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Quy trình"), exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await view.getByTestId("run-wr-1").click();
  await expect(view.getByTestId("ext-panel-acme.release-status")).toContainText("Ready to ship");
  await saveFrame(page, "extensions.panel.run", { "FR-X3": view.getByTestId("ext-panel-acme.release-status") });
});

test("extensions.panel.cards", async ({ page }) => {
  await boot(page, withPanels);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: t("Phần mở rộng"), exact: true })
    .click();
  await expect(page.getByTestId("ext-panel-far.notes-far")).toContainText("From a remote host");
  await saveFrame(page, "extensions.panel.cards", { "FR-X3": page.getByTestId("ext-panel-far.notes-far") });
});
