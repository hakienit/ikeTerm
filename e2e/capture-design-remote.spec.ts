import { expect, test, type Page } from "@playwright/test";
import { callsTo, emit, installTauri, type Fake } from "./mock";
import { english, saveFrame } from "./design-frame";
import { en } from "../src/lib/en";

/** The English of a Vietnamese label: the frames are in English. */
const t = (vi: string, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), en[vi] ?? vi);

/**
 * Not a test: IKE-238. Saves the frames of FRD 10, Remote hosts (docs/design/manifest.js), from mock data only: the hosts are
 * made-up names under example.com. A frame is saved only when the control of every requirement it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-remote --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const hosts = [
  { id: "h1", name: "Build box", destination: "dev@build.example.com", port: 2222, identity: "/home/dev/.ssh/id_ed25519" },
  { id: "h2", name: "Staging", destination: "dev@staging.example.com" },
  { id: "h3", name: "New server", destination: "dev@new.example.com" },
  { id: "h4", name: "No key", destination: "dev@nokey.example.com" },
];
const probes = {
  "dev@new.example.com": { ok: false, kind: "hostkey", message: "Host key verification failed.", runtimes: [], caps: [] },
  "dev@nokey.example.com": { ok: false, kind: "auth", message: "dev@nokey.example.com: Permission denied (publickey).", runtimes: [], caps: [] },
} as any;

async function remoteHosts(page: Page, over: Fake = {}) {
  await english(page);
  await installTauri(page, { hosts, probes, ...over } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: t("Cài đặt"), exact: true }).click();
  await page
    .getByRole("navigation", { name: t("Mục cài đặt") })
    .getByRole("button", { name: t("Host từ xa"), exact: true })
    .click();
  await page.waitForTimeout(400);
}
const row = (page: Page, name: string) => page.getByTestId("host-row").filter({ hasText: name });
const test_ = (page: Page, name: string) => row(page, name).getByRole("button", { name: `${t("Thử kết nối")} ${name}` });

test("remote.hosts.empty", async ({ page }) => {
  await remoteHosts(page, { hosts: [] });
  await saveFrame(page, "remote.hosts.empty", { "FR-R3": page.getByTestId("no-hosts") });
});

test("remote.hosts.list", async ({ page }) => {
  await remoteHosts(page);
  await saveFrame(page, "remote.hosts.list", { "FR-R3": page.getByTestId("host-list") });
});

test("remote.hosts.test-ok", async ({ page }) => {
  await remoteHosts(page);
  await test_(page, "Staging").click();
  await saveFrame(page, "remote.hosts.test-ok", { "FR-R3": row(page, "Staging").getByTestId("host-test") });
});

test("remote.hosts.test-hostkey", async ({ page }) => {
  await remoteHosts(page);
  await test_(page, "New server").click();
  await saveFrame(page, "remote.hosts.test-hostkey", {
    "FR-R1": row(page, "New server").getByTestId("host-ssh-line"),
    "FR-R2": row(page, "New server").getByTestId("host-test"),
  });
});

test("remote.hosts.test-auth", async ({ page }) => {
  await remoteHosts(page);
  await test_(page, "No key").click();
  await expect(row(page, "No key").getByTestId("host-test")).toContainText("Permission denied");
  await saveFrame(page, "remote.hosts.test-auth", { "FR-R2": row(page, "No key").getByTestId("host-test") });
});

test("remote.hosts.form", async ({ page }) => {
  await remoteHosts(page);
  await page
    .getByRole("button", { name: t("Thêm host") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("Tên"), { exact: true }).fill("Build box 2");
  await dialog.getByLabel(t("Máy (user@máy)")).fill("dev@build2.example.com");
  await dialog.getByRole("button", { name: t("Nâng cao") }).click();
  await dialog.getByLabel(t("Cổng SSH")).fill("2222");
  await saveFrame(page, "remote.hosts.form", { "FR-R3": dialog.getByLabel(t("Tệp khóa")) });
});

test("remote.hosts.form-error", async ({ page }) => {
  await remoteHosts(page);
  await page
    .getByRole("button", { name: t("Thêm host") })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("Tên"), { exact: true }).fill("Build box 2");
  await dialog.getByLabel(t("Máy (user@máy)")).fill("-oProxyCommand=evil");
  await dialog.getByRole("button", { name: t("Lưu") }).click();
  await saveFrame(page, "remote.hosts.form-error", {
    "FR-R3": dialog.getByText(t("Dạng user@máy hoặc tên trong ~/.ssh/config, không có khoảng trắng.")),
  });
});

test("remote.hosts.delete-confirm", async ({ page }) => {
  await remoteHosts(page);
  await page.getByRole("button", { name: `${t("Xóa")} Staging` }).click();
  await saveFrame(page, "remote.hosts.delete-confirm", { "FR-R3": page.getByRole("button", { name: t("Xóa"), exact: true }) });
});

// Agents › Workflows with two hosts: the runs of each, the connection of each, and the Run workflow dialog on a remote host.
const run = (id: string, name: string, at: string, state = "done") => ({
  id,
  workflowId: "wf",
  name,
  taskId: `tk-${id}`,
  state,
  ticket: "",
  createdAt: at,
  decidedBy: "desktop",
  trace: {},
  stages: [],
});
async function workflows(page: Page, noFramework = false) {
  await english(page);
  await installTauri(page, {
    hostWorkflows: true,
    wfWorkflows: [{ id: "feature", name: "Feature", description: "", stages: 2, steps: 3, builtin: true }],
    wfRuns: [run("wr-1", "Local run", "2026-12-05T10:00:00Z")],
    hosts: [{ id: "h1", name: "Build box", destination: "dev@build.example.com" }],
    remote: {
      h1: {
        workflows: noFramework ? [] : [{ id: "feature", name: "Feature", description: "", stages: 2, steps: 3, builtin: true }],
        runs: [run("wr-1", "Remote run", "2026-12-05T11:00:00Z")],
        gates: [],
      },
    },
  } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: "Workflows", exact: true })
    .click();
  const view = page.getByTestId("workflow-runs");
  await expect(view.getByTestId("run-host").first()).toBeVisible();
  return view;
}

test("remote.runs.list", async ({ page }) => {
  const view = await workflows(page);
  await saveFrame(page, "remote.runs.list", { "FR-R4": view.getByTestId("run-host").first(), "FR-R2": view.getByTestId("host-chip") });
});

test("remote.runs.lost", async ({ page }) => {
  const view = await workflows(page);
  await emit(page, "host-state", { hostId: "h1", state: "lost" });
  await expect(view.getByTestId("host-chip")).toContainText(t("mất kết nối, đang nối lại"));
  await saveFrame(page, "remote.runs.lost", { "FR-R2": view.getByTestId("host-chip") });
});

test("remote.runs.retrying", async ({ page }) => {
  const view = await workflows(page);
  await emit(page, "host-state", { hostId: "h1", state: "retrying", attempt: 1, seconds: 4, error: "timed out" });
  await saveFrame(page, "remote.runs.retrying", { "FR-R2": view.getByRole("button", { name: `${t("Nối lại")} Build box` }) });
});

test("remote.run.framework", async ({ page }) => {
  const view = await workflows(page, true);
  await view.getByRole("button", { name: t("Chạy quy trình") }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: t("Chạy ở") }).click();
  await page.getByRole("option", { name: "Build box" }).click();
  await dialog.getByRole("textbox", { name: t("Thư mục") }).fill("/srv/app");
  await expect(dialog.getByTestId("host-needs-framework")).toBeVisible();
  await saveFrame(page, "remote.run.framework", { "FR-R4": dialog.getByTestId("host-needs-framework") });
});
