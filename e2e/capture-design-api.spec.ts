import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";
import { english, saveFrame } from "./design-frame";
import { en } from "../src/lib/en";

/** The English of a Vietnamese label: the frames are in English. */
const t = (vi: string, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), en[vi] ?? vi);

/**
 * Not a test: IKE-238. Saves the frames of FRD 12, API and phone (docs/design/manifest.js), from mock data only: the tokens, the
 * bot token, the pairing codes, the phones and the Tailscale name are made up. A frame is saved only when the control of every
 * requirement it is listed for is on the screen.
 * Run: `CAPTURE=1 npx playwright test capture-design-api --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 1, locale: "en-US" });

const wf = { id: "wf-ship", name: "Ship", description: "", stages: 1, steps: 1, builtin: false };
const req = (id: string, kind: string, body: object, over: object = {}) => ({
  id,
  tokenId: "tok-1",
  tokenName: "CI bot",
  kind,
  body,
  state: "pending",
  createdAt: "2026-12-06T10:00:00Z",
  ...over,
});
const token = { id: "tok-1", name: "CI bot", scopes: ["read", "run"], createdAt: "2026-12-05T09:00:00Z", lastUsed: "2026-12-06T09:30:00Z" };

async function boot(page: Page, over: Fake = {}) {
  await english(page);
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [wf], wfRuns: [], ...over } as any);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}
/** Settings › Integrations, on a tab. */
async function hub(page: Page, tab: string, over: Fake = {}) {
  await boot(page, { phone: {}, ...over });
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
const save = (page: Page, text: string) => row(page, text).getByRole("button", { name: t("Lưu"), exact: true });
async function queue(page: Page, over: Fake) {
  await boot(page, over);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page
    .getByRole("group", { name: t("Cách xem"), exact: true })
    .getByRole("button", { name: "Agent tasks", exact: true })
    .click();
}

test("api.tokens.empty", async ({ page }) => {
  await hub(page, "API", { api: { tokens: [], requests: [] } } as any);
  await saveFrame(page, "api.tokens.empty", { "FR-P1": row(page, t("Địa chỉ")), "FR-P2": page.getByRole("button", { name: t("Tạo token") }) });
});

test("api.tokens.secret", async ({ page }) => {
  await hub(page, "API", { api: { tokens: [], requests: [] } } as any);
  await page.getByLabel(t("Tên token")).fill("CI bot");
  await page.getByLabel(t("Xin chạy quy trình")).click();
  await page.getByRole("button", { name: t("Tạo token") }).click();
  const shown = page.getByRole("dialog");
  await saveFrame(page, "api.tokens.secret", { "FR-P2": shown.getByTestId("api-secret") });
});

test("api.tokens.list", async ({ page }) => {
  await hub(page, "API", { api: { tokens: [token], requests: [], port: 47821 } } as any);
  await saveFrame(page, "api.tokens.list", { "FR-P1": row(page, t("Địa chỉ")), "FR-P2": row(page, "CI bot") });
});

test("api.tokens.revoke-confirm", async ({ page }) => {
  await hub(page, "API", { api: { tokens: [token], requests: [], port: 47821 } } as any);
  await page.getByTestId("api-revoke-tok-1").click();
  await saveFrame(page, "api.tokens.revoke-confirm", { "FR-P2": confirm(page).getByRole("button", { name: t("Thu hồi") }) });
});

const requests = {
  api: {
    tokens: [],
    requests: [
      req("req-1", "task", { title: "Fix the flaky test", prompt: "Look at the stages test", cwd: "/r/app" }),
      req("req-2", "run", { workflow: "wf-ship", task: "Ship the login fix", ticket: "IKE-9", cwd: "/elsewhere" }),
      req("req-3", "task", { title: "Something odd", prompt: "rm -rf", cwd: "/r/app" }),
    ],
  },
} as any;

test("api.requests.queue", async ({ page }) => {
  await queue(page, requests);
  const q = page.getByTestId("api-queue");
  await expect(q.locator("[data-testid^=api-request-]")).toHaveCount(3);
  await saveFrame(page, "api.requests.queue", {
    "FR-P3": q.getByTestId("api-request-req-1"),
    "FR-P4": q.getByTestId("api-request-req-2"),
    "FR-P5": q.getByTestId("api-request-req-3").getByRole("button", { name: t("Từ chối") }),
  });
});

test("api.requests.approve-run", async ({ page }) => {
  await queue(page, requests);
  await page
    .getByTestId("api-queue")
    .getByTestId("api-request-req-2")
    .getByRole("button", { name: t("Duyệt") })
    .click();
  const dialog = page.getByRole("dialog");
  await saveFrame(page, "api.requests.approve-run", {
    "FR-P4": dialog.getByTestId("fixed-workflow"),
    "FR-P5": dialog.getByRole("button", { name: t("Duyệt và chạy") }),
  });
});

test("api.requests.phone", async ({ page }) => {
  await queue(page, {
    api: {
      tokens: [],
      requests: [
        req("req-p", "task", { title: "Fix login", prompt: "Look at it", cwd: "/r/app" }, { tokenId: "phone-bot", tokenName: "Phone bot" }),
        req("req-w", "task", { title: "Bump deps", prompt: "Update them", cwd: "/r/app" }, { tokenId: "phone-web:dev-1", tokenName: "Pixel" }),
      ],
    },
  } as any);
  await saveFrame(page, "api.requests.phone", { "FR-P6": page.getByTestId("api-request-req-p"), "FR-P7": page.getByTestId("api-request-req-w") });
});

test("api.bot.setup", async ({ page }) => {
  await hub(page, "Điện thoại");
  await page.getByLabel(t("Thư mục điện thoại được dùng")).fill("/r/app\n/r/lib");
  await saveFrame(page, "api.bot.setup", {
    "FR-P4": row(page, t("Việc điện thoại được xin")),
    "FR-P6": page.getByRole("button", { name: t("Gắn tài khoản"), exact: true }),
  });
});

test("api.bot.pairing", async ({ page }) => {
  await hub(page, "Điện thoại");
  await page.getByLabel(t("Token bot")).fill("example-bot-token");
  await save(page, t("Token bot")).click();
  await page.getByLabel(t("Gắn tài khoản"), { exact: true }).fill("111111111111111111");
  await page.getByRole("button", { name: t("Gắn tài khoản"), exact: true }).click();
  await expect(page.getByTestId("phone-code")).toBeVisible();
  await saveFrame(page, "api.bot.pairing", { "FR-P6": page.getByTestId("phone-code") });
});

test("api.bot.paired", async ({ page }) => {
  await hub(page, "Điện thoại", { phone: { paired: true, userId: "111111111111111111", enabled: true, running: true } } as any);
  await saveFrame(page, "api.bot.paired", { "FR-P6": page.getByTestId("phone-user"), "FR-P8": page.getByRole("checkbox", { name: t("Nghe tin thoại") }) });
});

test("api.bot.voice", async ({ page }) => {
  await hub(page, "Điện thoại", { phone: { paired: true, userId: "111111111111111111", enabled: true, running: true } } as any);
  const voice = row(page, t("Nghe tin thoại"));
  await voice.getByRole("checkbox", { name: t("Nghe tin thoại") }).click();
  await voice.getByLabel(t("Đường dẫn whisper-cli")).fill("/opt/homebrew/bin/whisper-cli");
  await voice.getByLabel(t("Đường dẫn model")).fill("/models/ggml-small.bin");
  await saveFrame(page, "api.bot.voice", { "FR-P8": voice.getByLabel(t("Đường dẫn model")) });
});

test("api.web.on", async ({ page }) => {
  await hub(page, "Điện thoại", {
    phoneWeb: { enabled: true, tsName: "mac.example.ts.net" },
    tailscale: { installed: true, running: true, name: "mac.example.ts.net", serves: true, funnelTo: null },
  } as any);
  await saveFrame(page, "api.web.on", { "FR-P7": page.getByTestId("phone-web-tailscale") });
});

test("api.web.pairing", async ({ page }) => {
  await hub(page, "Điện thoại", {
    phoneWeb: {
      enabled: true,
      devices: [{ id: "dev-old", name: "iPhone", createdAt: "2026-12-01T09:00:00Z", lastSeen: "2026-12-05T18:00:00Z" }],
    },
  } as any);
  await page.getByRole("button", { name: t("Tạo mã") }).click();
  await expect(page.getByTestId("phone-web-code")).toBeVisible();
  await saveFrame(page, "api.web.pairing", { "FR-P7": page.getByTestId("phone-web-code") });
});

test("api.web.revoke-confirm", async ({ page }) => {
  await hub(page, "Điện thoại", {
    phoneWeb: {
      enabled: true,
      devices: [{ id: "dev-old", name: "iPhone", createdAt: "2026-12-01T09:00:00Z", lastSeen: "2026-12-05T18:00:00Z" }],
    },
  } as any);
  await page
    .getByTestId("phone-web-device-dev-old")
    .getByRole("button", { name: t("Thu hồi") })
    .click();
  await saveFrame(page, "api.web.revoke-confirm", { "FR-P7": confirm(page).getByRole("button", { name: t("Thu hồi") }) });
});

test("api.web.pin", async ({ page }) => {
  await hub(page, "Điện thoại", { phoneWeb: { enabled: true, lan: true, approvals: true, pinLocked: true } } as any);
  await saveFrame(page, "api.web.pin", { "FR-P7": page.getByRole("button", { name: t("Mở khóa") }) });
});

test("api.web.lan-confirm", async ({ page }) => {
  await hub(page, "Điện thoại", { phoneWeb: { enabled: true, lan: true, approvals: true, pinSet: true } } as any);
  await page.getByRole("checkbox", { name: t("Cho duyệt qua mạng nội bộ") }).click();
  await saveFrame(page, "api.web.lan-confirm", { "FR-P7": confirm(page).getByRole("button", { name: t("Cho duyệt") }) });
});

test("api.bot.panel", async ({ page }) => {
  await boot(page, {
    repo: "/r/app",
    botAnswer: {
      reply: "Two jobs look worth doing.",
      reads: [{ tool: "overview", count: 12, keys: [] }],
      files: true,
      actions: [
        { type: "task", title: "Fix the flaky test", prompt: "Look at the stages test", cwd: "/r/app" },
        { type: "run", workflow: "wf-ship", task: "Ship the login fix", ticket: "IKE-9", cwd: "/r/app" },
      ],
    },
  } as any);
  await page
    .getByRole("group", { name: t("Chế độ xem") })
    .getByRole("button", { name: "Agents" })
    .click();
  await page.getByRole("button", { name: "Bot", exact: true }).click();
  const chat = page.getByRole("complementary", { name: "Bot" }).getByTestId("bot-chat");
  await chat.getByLabel(t("Tin nhắn cho bot")).fill("anything to do?");
  await chat.getByLabel(t("Tin nhắn cho bot")).press("Enter");
  await expect(chat.getByTestId("bot-action")).toHaveCount(2);
  // the frame holds the repos the bot sees and the note on the model provider
  for (const id of ["bot-repos", "bot-provider-note"]) await expect(chat.getByTestId(id)).toBeVisible();
  // a card's buttons are off for its first second: the frame holds them on
  for (const n of [0, 1])
    await expect(
      chat
        .getByTestId("bot-action")
        .nth(n)
        .getByRole("button", { name: t("Duyệt"), exact: true }),
    ).toHaveAttribute("aria-disabled", "false");
  await saveFrame(page, "api.bot.panel", { "FR-P6": chat.getByTestId("bot-action").first(), "FR-P9": page.getByTestId("bot-repos") });
});
