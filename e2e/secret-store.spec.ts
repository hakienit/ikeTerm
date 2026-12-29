import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

/**
 * IKE-276 (H4), from docs/h4-key-store-spec.md: ACs 12, 13, 17b, 21 and 26 (the UI side), the texts and test ids of section 10.4.
 * The mock's `secretStore` answers `secret_store` per host; `secret_set` rejects like the host does (mock.ts).
 */

const LINE = "secret-store";
const text = {
  keychain: "Token của máy này nằm trong kho khóa của hệ thống.",
  pending: "Còn 2 token chưa chuyển khỏi tệp cũ; bấm Thử lại hoặc khởi động lại.",
  fileSwitch: "Token nằm trong tệp trên máy này, không có kho khóa (đã bật).",
  absent: "Không có kho khóa, chưa lưu token.",
  locked: "Kho khóa đang khóa hoặc lời hỏi đã bị hủy. Mở khóa rồi bấm Thử lại.",
  dialogStays: "Nếu còn một hộp thoại mở khóa của hệ thống trên màn hình",
  oldHost: "Host này là bản cũ: khởi động lại host sau khi cập nhật để dùng token.",
  unfenced: "Lần chạy không có hàng rào: Bash của lần chạy đọc được token của host này.",
  warning: "kém an toàn hơn kho khóa",
};

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

/** Settings › Tích hợp › the tab; Tracker is the first one. */
async function integrations(page: Page, tab?: string) {
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  await page.getByRole("button", { name: "Tích hợp", exact: true }).click();
  if (tab) await page.getByRole("button", { name: tab, exact: true }).click();
  return page.getByRole("region", { name: "Cài đặt" });
}

/** Settings › Agent, where the host's switch and the unfenced line live. */
async function agent(page: Page) {
  await page.getByRole("button", { name: "Cài đặt" }).first().click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  return settings;
}

const storeCalls = async (page: Page) => (await callsTo(page, "secret_store")).map((c) => c.args);
const host = { id: "h1", name: "Build box", destination: "me@build" };

test("AC26: Tracker and Phone bot each say the host keeps its tokens in the system key store", async ({ page }) => {
  await boot(page, { phone: {} } as any);
  const settings = await integrations(page);
  const line = settings.getByTestId(LINE).first();
  await expect(line).toHaveText(text.keychain);
  await expect(line).toHaveAttribute("data-state", "keychain");
  await expect(settings.getByTestId("secret-store-retry")).toHaveCount(0);
  await page.getByRole("button", { name: "Điện thoại", exact: true }).click();
  await expect(settings.getByTestId(LINE).first()).toHaveText(text.keychain);
  await expect(settings.getByTestId("secret-store-retry")).toHaveCount(0);
});

test("AC26, AC17b: tokens still in the old file are counted and 'Thử lại' asks the host to retry once and clears the count", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "keychain", pending: 2, retryTo: { kind: "keychain", pending: 0 } } } });
  const settings = await integrations(page);
  await expect(settings.getByTestId(LINE).first()).toContainText(text.pending);
  expect(await storeCalls(page)).not.toContainEqual(expect.objectContaining({ retry: true }));
  await settings.getByTestId("secret-store-retry").click();
  await expect.poll(async () => (await storeCalls(page)).filter((a) => a.retry === true).length).toBe(1);
  await expect(settings.getByTestId(LINE).first()).toHaveText(text.keychain);
  await expect(settings.getByTestId("secret-store-retry")).toHaveCount(0);
});

for (const tab of [undefined, "Điện thoại"]) {
  test(`AC17b, AC26: a locked key store on the ${tab ?? "Tracker"} tab says an unlock dialog can stay on screen, offers 'Thử lại', and the retry unlocks it`, async ({
    page,
  }) => {
    await boot(page, { phone: {}, secretStore: { local: { kind: "unavailable", reason: "locked", retryTo: { kind: "keychain" } } } } as any);
    const settings = await integrations(page, tab);
    const line = settings.getByTestId(LINE).first();
    await expect(line).toHaveAttribute("data-state", "unavailable:locked");
    await expect(line).toContainText(text.locked);
    await expect(line).toContainText(text.dialogStays);
    await expect(settings.getByTestId("secret-store-retry")).toHaveText("Thử lại");
    await settings.getByTestId("secret-store-retry").click();
    await expect.poll(async () => (await storeCalls(page)).some((a) => a.retry === true)).toBe(true);
    await expect(line).toHaveAttribute("data-state", "keychain");
  });
}

test("AC17b: a locked store still locked after 'Thử lại' keeps saying so and keeps the button", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "unavailable", reason: "locked" } } });
  const settings = await integrations(page);
  await settings.getByTestId("secret-store-retry").click();
  await expect.poll(async () => (await storeCalls(page)).filter((a) => a.retry === true).length).toBe(1);
  await expect(settings.getByTestId(LINE).first()).toHaveAttribute("data-state", "unavailable:locked");
  await expect(settings.getByTestId("secret-store-retry")).toBeVisible();
});

test("AC12, AC26: a host with no key store says tokens are not saved, and the file switch is off with no warning shown", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "absent" } } });
  const tracker = await integrations(page);
  const line = tracker.getByTestId(LINE).first();
  await expect(line).toHaveAttribute("data-state", "absent");
  await expect(line).toContainText(text.absent);
  await page.keyboard.press("Escape");
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-file")).not.toBeChecked();
  await expect(settings.getByTestId("secret-store-file-warning")).toHaveCount(0);
  await expect(settings.getByText("Giữ token trong tệp trên máy này")).toBeVisible();
});

test("AC12: a Linear key the host cannot store is not saved, the card still says not set up and shows the reason; no file switch means no secret", async ({
  page,
}) => {
  await boot(page, { secretStore: { local: { kind: "absent" } } });
  const settings = await integrations(page);
  const card = settings.getByRole("heading", { name: "Linear", exact: true }).locator("..").locator("..");
  await card.getByLabel("API key").fill("lin_api_secret123");
  await card.getByRole("button", { name: "Lưu" }).click();
  await expect(card).toContainText(text.absent);
  await expect(card.locator("[data-tracker-state]")).toHaveText("Chưa cấu hình");
  expect(await callsTo(page, "monitor_exec")).toHaveLength(0);
});

test("AC12: a save the store refuses (read-back differs) shows the reason the host gave in the Phone bot panel and the token is not marked saved", async ({
  page,
}) => {
  await boot(page, { phone: {}, secretSetError: "Kho khóa ghi không đọc lại được: giá trị khác." } as any);
  const settings = await integrations(page, "Điện thoại");
  await settings.getByLabel("Token bot").fill("not-a-real-token");
  await settings.locator("[data-setting-row]").filter({ hasText: "Token bot" }).getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(settings).toContainText("Kho khóa ghi không đọc lại được: giá trị khác.");
  expect((await callsTo(page, "secret_set"))[0].args).toEqual({ name: "discord:bot", value: "not-a-real-token" });
});

test("AC12, AC26: a locked store rejects a save with its cause and nothing is written", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "unavailable", reason: "locked" } } });
  const settings = await integrations(page);
  const card = settings.getByRole("heading", { name: "Linear", exact: true }).locator("..").locator("..");
  await card.getByLabel("API key").fill("lin_api_secret123");
  await card.getByRole("button", { name: "Lưu" }).click();
  await expect(card).toContainText("Kho khóa đang khóa, chưa lưu token.");
  await expect(card.locator('[data-tracker-state="on"]')).toHaveCount(0);
});

test("AC12: the file switch asks first with the lower-protection warning, sends secrets.store with inFile on confirm, then shows the state and saves a token", async ({
  page,
}) => {
  await boot(page, { secretStore: { local: { kind: "absent" } } });
  const settings = await agent(page);
  const sw = settings.getByTestId("secret-store-file");
  await expect(sw).not.toBeChecked();
  // cancel: nothing is sent
  await sw.click();
  const warning = settings.getByTestId("secret-store-file-warning");
  await expect(warning).toContainText(text.warning);
  await expect(warning).toContainText("Lần chạy có hàng rào vẫn không đọc được.");
  await warning.getByTestId("secret-store-file-cancel").click();
  await expect(warning).toHaveCount(0);
  expect((await storeCalls(page)).filter((a) => a.inFile !== undefined)).toEqual([]);
  await expect(sw).not.toBeChecked();
  // confirm
  await sw.click();
  await warning.getByTestId("secret-store-file-confirm").click();
  await expect.poll(async () => (await storeCalls(page)).filter((a) => a.inFile === true).length).toBe(1);
  await expect(sw).toBeChecked();
  await expect(warning).toHaveCount(0);
  // the Tracker tab now says the tokens are in the file, and a key is saved
  await page.keyboard.press("Escape");
  const tracker = await integrations(page);
  const line = tracker.getByTestId(LINE).first();
  await expect(line).toHaveAttribute("data-state", "file:switch");
  await expect(line).toContainText(text.fileSwitch);
  const card = tracker.getByRole("heading", { name: "Linear", exact: true }).locator("..").locator("..");
  await card.getByLabel("API key").fill("lin_api_secret123");
  await card.getByRole("button", { name: "Lưu" }).click();
  await expect.poll(async () => (await callsTo(page, "secret_set")).length).toBe(1);
});

test("AC12: turning the file switch off sends inFile false without a warning and the host is 'no key store' again", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "file", reason: "switch", inFile: true } } });
  const settings = await agent(page);
  const sw = settings.getByTestId("secret-store-file");
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(settings.getByTestId("secret-store-file-warning")).toHaveCount(0);
  await expect.poll(async () => (await storeCalls(page)).filter((a) => a.inFile === false).length).toBe(1);
  await expect(sw).not.toBeChecked();
});

test("AC12: a locked store also offers the file switch, off", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "unavailable", reason: "locked" } } });
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-file")).not.toBeChecked();
});

test("AC12: a host with the old secrets.json and no key store has the switch off", async ({ page }) => {
  await boot(page, { secretStore: { local: { kind: "file", reason: "legacy" } } });
  const tracker = await integrations(page);
  await expect(tracker.getByTestId(LINE).first()).toContainText("Không có kho khóa: host vẫn đọc tệp secrets.json cũ và không xóa nó.");
  await page.keyboard.press("Escape");
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-file")).not.toBeChecked();
});

for (const [name, state] of [
  ["a working key store", { kind: "keychain" }],
  ["Windows Credential Manager", { kind: "credman" }],
  ["Linux, which keeps its tokens in a file", { kind: "file", reason: "linux" }],
] as const) {
  test(`AC12: ${name} has no file switch to turn on`, async ({ page }) => {
    await boot(page, { secretStore: { local: state } });
    const settings = await agent(page);
    await expect(settings.getByTestId("sandbox-unfenced")).toHaveCount(0);
    await expect(settings.getByTestId("secret-store-file")).toHaveCount(0);
  });
}

test("AC26: each host has its own state and its own switch: the picked host is the one asked and set", async ({ page }) => {
  await boot(page, { hosts: [host], secretStore: { local: { kind: "keychain" }, h1: { kind: "absent" } } });
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-file")).toHaveCount(0);
  await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "Build box" }).click();
  await expect.poll(async () => (await storeCalls(page)).some((a) => a.hostId === "h1")).toBe(true);
  const sw = settings.getByTestId("secret-store-file");
  await expect(sw).not.toBeChecked();
  // the picked host is another machine: its sentences say so
  await expect(settings.getByText("Giữ token trong tệp trên host này")).toBeVisible();
  await sw.click();
  await expect(settings.getByTestId("secret-store-file-warning")).toContainText("một tệp trên host này");
  await settings.getByTestId("secret-store-file-warning").getByTestId("secret-store-file-confirm").click();
  await expect(sw).toBeChecked();
  await expect(settings.getByTestId("secret-store")).toContainText("trên host này");
  expect((await storeCalls(page)).filter((a) => a.inFile === true)).toEqual([expect.objectContaining({ hostId: "h1", inFile: true })]);
});

test("AC21: a run without a fence says Bash can read the host's tokens, and a fenced run says nothing", async ({ page }) => {
  await boot(page);
  const fenced = await agent(page);
  await expect(fenced.getByTestId("sandbox-unfenced")).toHaveCount(0);
  await expect(fenced.getByTestId("secret-store-unfenced")).toHaveCount(0);
});

test("AC21: with the sandbox off the unfenced note about the host's tokens shows", async ({ page }) => {
  await boot(page, { sandbox: { off: true } } as any);
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-unfenced")).toHaveText(text.unfenced);
});

test("AC21: a missing sandbox tool (the fence cannot start) shows the unfenced note", async ({ page }) => {
  await boot(page, { sandbox: { missing: "bubblewrap" } } as any);
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-unfenced")).toHaveText(text.unfenced);
});

test("AC21: an account file that widens the fence shows the unfenced note although the sandbox is on", async ({ page }) => {
  await boot(page, { sandbox: { widenedBy: ["~/.claude/settings.json: sandbox.excludedCommands"] } } as any);
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-unfenced")).toHaveText(text.unfenced);
});

test("AC26: a host without the cap secrets (a previous release) shows only that it is old: no retry, no switch, no unfenced note", async ({ page }) => {
  await boot(page, { secretStore: { local: null } });
  const tracker = await integrations(page);
  await expect(tracker.getByTestId(LINE).first()).toHaveAttribute("data-state", "nocap");
  await expect(tracker.getByTestId(LINE).first()).toHaveText(text.oldHost);
  await expect(tracker.getByTestId("secret-store-retry")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const settings = await agent(page);
  await expect(settings.getByTestId("secret-store-file")).toHaveCount(0);
});

test("AC13: a remote host that cannot store the token refuses the push and the dialog shows the host's reason, with no test run on the host", async ({
  page,
}) => {
  await boot(page, {
    jira: { host: "acme.atlassian.net", flavor: "cloud", email: "a@b.c" },
    secrets: ["jira:acme.atlassian.net"],
    hosts: [host],
    remote: { h1: { workflows: [{ id: "wf-fix", name: "Fix", description: "", stages: 1, steps: 1, builtin: false }], runs: [], gates: [] } },
    hostMonitorTest: [],
    hostSecretPushError: text.absent,
  } as any);
  await page.getByRole("button", { name: "Monitor", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Monitor" });
  await panel.getByRole("button", { name: "Monitor", exact: true }).first().click();
  const dialog = page.getByRole("dialog").first();
  await dialog.getByRole("button", { name: /Host của máy này/ }).click();
  await page.getByRole("menuitemradio", { name: /Host Build box/ }).click();
  await dialog.getByLabel("Thư mục trên host đó").fill("/srv/app");
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("radio", { name: /^Issue \/ ticket/ }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await dialog.getByRole("button", { name: "Chọn…" }).click();
  await page.getByRole("menuitemradio", { name: "Fix" }).click();
  await dialog.getByRole("button", { name: "Tiếp" }).click();
  await page.getByRole("dialog", { name: "Gửi token sang host" }).getByRole("button", { name: "Gửi" }).click();
  await expect(dialog).toContainText(text.absent);
  expect((await callsTo(page, "host_monitor_secret_push")).length).toBe(1);
  expect(await callsTo(page, "host_monitor_test")).toHaveLength(0);
});
