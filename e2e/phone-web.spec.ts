import { test, expect, devices, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// The phone page (Phase 7, D1; src-tauri/phone-web) on a phone-sized screen. The host is played here: the page's files as the host serves them,
// and its JSON paths answered from a little state of the test's own.
test.use({ ...devices["iPhone 13"], browserName: "chromium", locale: "vi-VN" });

const ORIGIN = "http://phone.test";
const FILES: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};

type Host = {
  code: string;
  token: string;
  messages: { id: number; mine: boolean; text: string }[];
  waiting: boolean;
  revoked: boolean;
  calls: string[];
  /** What /v1/overview adds (D2), and how /v1/decide answers a body. */
  overview?: Record<string, unknown>;
  decide?: (b: any) => [number, unknown];
  decided?: any[];
};

async function host(page: Page, h: Host) {
  await page.route(`${ORIGIN}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const file = FILES[url.pathname];
    if (req.method() === "GET" && file) {
      // the host's own headers (phone_web.rs SECURITY), so the page is tried under its real CSP
      return route.fulfill({
        status: 200,
        contentType: file[1],
        headers: { "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" },
        body: readFileSync(`src-tauri/phone-web/${file[0]}`),
      });
    }
    h.calls.push(`${req.method()} ${url.pathname}${url.search}`);
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/pair") {
      const b = req.postDataJSON();
      return b.code === h.code
        ? json(200, { token: h.token, device: { id: "dev-1", name: b.name } })
        : json(403, { error: "the code is not the one shown in ikeTerm" });
    }
    if (req.headers()["authorization"] !== `Bearer ${h.token}` || h.revoked) return json(401, { error: "pair this phone first" });
    if (url.pathname === "/v1/messages" && req.method() === "POST") {
      const id = h.messages.length + 1;
      h.messages.push({ id, mine: true, text: req.postDataJSON().text });
      h.waiting = true;
      return json(202, { id });
    }
    if (url.pathname === "/v1/messages") {
      const after = Number(url.searchParams.get("after") ?? 0);
      return json(200, { messages: h.messages.filter((m) => m.id > after), waiting: h.waiting });
    }
    if (url.pathname === "/v1/decide" && h.decide) {
      const b = req.postDataJSON();
      h.decided?.push(b);
      return json(...h.decide(b));
    }
    if (url.pathname === "/v1/overview" && h.overview) return json(200, h.overview);
    if (url.pathname === "/v1/overview") {
      return json(200, {
        device: { id: "dev-1", name: "Pixel" },
        runs: [{ id: "run-1", name: "Ship", state: "running", progress: { done: 2, total: 5 } }],
        tasks: [{ id: "t-1", title: "Fix <b>login</b>", state: "new" }],
        gates: [{ id: "g-1", kind: "before_run", task: "t-1" }],
      });
    }
    return json(404, { error: "no such path" });
  });
}

test("Phone page: a code pairs the phone, a message is answered, the overview reads the host, and a revoked phone goes back to pairing", async ({ page }) => {
  const h: Host = { code: "604217", token: "iktp_test", messages: [], waiting: false, revoked: false, calls: [] };
  await host(page, h);
  const errors: string[] = [];
  // no call the page did not mean: the browser's own ask for /favicon.ico would be a 401 on the host
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  // the 403 and 401 the test asks for are logged by the browser; anything else (a CSP refusal, a script error) is not expected
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/`);
  // a wrong code is said in the page's words
  await page.getByLabel("Mã gắn").fill("111111");
  await page.getByLabel("Tên máy này").fill("Pixel");
  await page.getByRole("button", { name: "Gắn" }).click();
  await expect(page.getByRole("alert").first()).toHaveText("Mã không đúng hoặc đã hết hạn. Tạo mã mới trong ikeTerm.");
  await page.getByLabel("Mã gắn").fill("604217");
  await page.getByRole("button", { name: "Gắn" }).click();
  await expect(page.getByRole("button", { name: "Chat" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("ikt-phone-token"))).toBe("iktp_test");

  // a message, the bot thinking, then its answer
  await page.getByLabel("Tin nhắn").fill("Có gì đang chạy?");
  await page.getByRole("button", { name: "Gửi" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Có gì đang chạy?" })).toBeVisible();
  await expect(page.getByText("Bot đang trả lời…")).toBeVisible();
  h.messages.push({ id: 2, mine: false, text: "Ship đang chạy, 2/5 bước." });
  h.waiting = false;
  await expect(page.getByRole("listitem").filter({ hasText: "Ship đang chạy, 2/5 bước." })).toBeVisible();
  await expect(page.getByText("Bot đang trả lời…")).toBeHidden();
  // it fits the screen: nothing wider than the phone
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // the overview: text from the host is shown as text, never as markup
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Ship" })).toContainText("đang chạy · 2/5");
  await expect(page.getByRole("listitem").filter({ hasText: "Fix <b>login</b>" })).toContainText("mới");
  await expect(page.locator("#tasks b")).toHaveCount(0);
  await expect(page.locator("#gates")).toContainText("Duyệt trước khi chạy");
  await expect(page.locator("#runs")).not.toContainText("Không có.");

  // revoked in the app: the next call goes back to pairing and the token is gone
  h.revoked = true;
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByLabel("Tin nhắn").fill("còn đó không?");
  await page.getByRole("button", { name: "Gửi" }).click();
  await expect(page.getByLabel("Mã gắn")).toBeVisible();
  await expect(page.locator("#pair-error")).toHaveText("Máy này đã bị thu hồi. Gắn lại bằng một mã mới.");
  expect(await page.evaluate(() => localStorage.getItem("ikt-phone-token"))).toBeNull();

  // paired again, "Quên máy này" asks first and only then forgets
  h.revoked = false;
  h.calls.length = 0;
  await page.getByLabel("Mã gắn").fill("604217");
  await page.getByRole("button", { name: "Gắn" }).click();
  // each message is shown once, however many looks overlapped
  await expect(page.getByRole("listitem").filter({ hasText: "Có gì đang chạy?" })).toHaveCount(1);
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Quên máy này" }).click();
  await expect(page.getByRole("button", { name: "Chat" })).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Quên máy này" }).click();
  await expect(page.getByLabel("Mã gắn")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("ikt-phone-token"))).toBeNull();
  expect(asked).not.toContain("/favicon.ico");
  expect(errors).toEqual([]);
});

test("Phone page: a phone that cannot decide is never asked for its PIN; one that can sees all it approves, and the PIN is sent once and kept nowhere", async ({
  page,
}) => {
  const long = Array.from({ length: 80 }, (_, i) => `line ${i} of the prompt`).join("\n");
  const proposal = { id: "rq-1", kind: "task", title: "Fix login", prompt: long, cwd: "/Users/me/app" };
  const run = { id: "rq-2", kind: "run", workflow: "ship", ticket: "IKE-9", task: "Ship it", cwd: "/Users/me/app", how: "chỉ đọc, tối đa 25 lượt, 600 giây" };
  const gate = { id: "gt-1", kind: "before_run", task: "tk-1", title: "Deploy", run: null, stage: null };
  const base = { device: { id: "dev-1", name: "Pixel" }, runs: [], tasks: [], proposals: [proposal, run], gates: [gate], profileRev: "rev-1" };
  const h: Host = {
    code: "604217",
    token: "iktp_test",
    messages: [],
    waiting: false,
    revoked: false,
    calls: [],
    overview: { ...base, canDecide: false, why: "no_pin" },
    decided: [],
    decide: (b) =>
      b.pin !== "482913"
        ? [403, { error: "the PIN is wrong", code: "wrong_pin", left: 4 }]
        : b.kind === "gate"
          ? [409, { error: "decided", code: "decided" }]
          : [200, { message: "Đã tạo task tk-9. Chưa chạy.", state: "approved" }],
  };
  await host(page, h);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => localStorage.setItem("ikt-phone-token", "iktp_test"));
  await page.reload();
  await page.getByRole("button", { name: "Tình hình" }).click();

  // no PIN set in the app: everything is shown, nothing can be pressed, no PIN is asked for
  await expect(page.locator("#proposals")).toContainText("Tạo task: Fix login");
  await expect(page.locator("#proposals")).toContainText("Chạy quy trình ship (IKE-9)");
  await expect(page.locator("#proposals")).toContainText("chỉ đọc, tối đa 25 lượt");
  await expect(page.locator("#gates")).toContainText("Duyệt trước khi chạy: Deploy");
  await expect(page.getByText("Chưa có PIN.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  await expect(page.locator("#pin")).toBeHidden();
  // a long prompt scrolls inside its own box, and the page stays as wide as the phone
  const pre = page.locator("#proposals pre.detail").first();
  expect(await pre.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // a PIN set: the buttons, then the form
  h.overview = { ...base, canDecide: true, why: null };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await page.locator("#proposals li").first().getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.locator("#decide-what")).toHaveText("Duyệt: Tạo task: Fix login");
  await page.getByLabel("PIN").fill("111111");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-error")).toHaveText("PIN sai. Còn 4 lần thử.");
  await expect(page.getByLabel("PIN")).toHaveValue("");
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã tạo task tk-9. Chưa chạy.");
  await expect(page.locator("#decide-form")).toBeHidden();
  expect(h.decided).toEqual([
    { kind: "proposal", id: "rq-1", approve: true, pin: "111111", profileRev: "rev-1" },
    { kind: "proposal", id: "rq-1", approve: true, pin: "482913", profileRev: "rev-1" },
  ]);
  // a gate decided meanwhile in the app
  await page.locator("#gates li").first().getByRole("button", { name: "Từ chối" }).click();
  await expect(page.locator("#decide-ok")).toHaveText("Từ chối");
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Việc này đã được quyết định.");
  // the PIN is kept nowhere on the phone
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(kept).not.toContain("482913");

  // locked after wrong PINs: the open form goes, and the page says where to unlock
  await page.locator("#proposals li").nth(1).getByRole("button", { name: "Duyệt", exact: true }).click();
  h.overview = { ...base, canDecide: false, why: "locked" };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect(page.getByText("Duyệt đã bị khóa sau 5 lần sai PIN.", { exact: false })).toBeVisible();
  await expect(page.locator("#unfenced")).toBeHidden();

  // the host runs its agents unfenced (IKE-228): a band above what waits while a run or a gate does, not for a task alone
  const warn = "Cảnh báo: host chạy tác tử không có hàng rào (Windows không có sandbox). Tác tử có thể tự duyệt bước của chính nó.";
  h.overview = { ...base, canDecide: true, why: null, unfenced: warn };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.getByRole("note")).toHaveText(warn);
  h.overview = { ...base, proposals: [proposal], gates: [], canDecide: true, why: null, unfenced: warn };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#proposals")).not.toContainText("Chạy quy trình");
  await expect(page.locator("#unfenced")).toBeHidden();
  expect(errors).toEqual([]);
});

/** A paired phone on the overview tab, for the proposal tests: the host answers /v1/decide with `decide` and /v1/overview with `h.overview`. */
async function overviewTab(page: Page, h: Host) {
  await host(page, h);
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => localStorage.setItem("ikt-phone-token", "iktp_test"));
  await page.reload();
  await page.getByRole("button", { name: "Tình hình" }).click();
}

const own = { id: "rq-1", kind: "task", title: "Fix login", prompt: "from the page", cwd: "/Users/me/app", from: "phone" };
const fromDiscord = { id: "rq-2", kind: "task", title: "Fix <b>login</b>", prompt: "echo <b>x</b>", cwd: "/Users/me/app", from: "discord" };
const hostOf = (overview: Record<string, unknown>, decide: Host["decide"]): Host => ({
  code: "604217",
  token: "iktp_test",
  messages: [],
  waiting: false,
  revoked: false,
  calls: [],
  decided: [],
  overview: { device: { id: "dev-1", name: "Pixel" }, runs: [], tasks: [], gates: [], canDecide: true, why: null, profileRev: "rev-1", ...overview },
  decide,
});

test("Phone page: a Discord proposal is marked 'từ Discord', shown as text, and approved with the PIN and the profile revision the page showed", async ({
  page,
}) => {
  const h = hostOf({ proposals: [own, fromDiscord] }, () => [200, { message: "Đã tạo task tk-9. Chưa chạy.", state: "approved" }]);
  await overviewTab(page, h);
  const li = page.locator("#proposals li").filter({ hasText: "từ Discord" });
  await expect(page.locator("#proposals li")).toHaveCount(2);
  await expect(li).toHaveCount(1);
  // only the Discord one has the mark; the page's own proposal has none
  await expect(page.locator("#proposals li").filter({ hasText: "Fix login" }).first()).not.toContainText("từ Discord");
  // text from Discord stays text: a tag in the title or the prompt is never markup
  await expect(li).toContainText("Tạo task: Fix <b>login</b>");
  await expect(li).toContainText("echo <b>x</b>");
  await expect(page.locator("#proposals b")).toHaveCount(0);
  // approving needs the PIN, and sends back the revision of the overview it was shown in
  await li.getByRole("button", { name: "Duyệt", exact: true }).click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã tạo task tk-9. Chưa chạy.");
  expect(h.decided).toEqual([{ kind: "proposal", id: "rq-2", approve: true, pin: "482913", profileRev: "rev-1" }]);
});

test("Phone page: an app-only proposal shows only Từ chối and the note, a rejection needs no profile revision, and a 403 app_only is said in the page's words", async ({
  page,
}) => {
  const hidden = { ...fromDiscord, id: "rq-3", title: "Hidden", prompt: "a\u200Bb", appOnly: true };
  const h = hostOf({ proposals: [hidden, own] }, (b) =>
    b.approve ? [403, { error: "app only", code: "app_only" }] : [200, { message: "Đã từ chối.", state: "rejected" }],
  );
  await overviewTab(page, h);
  const only = page.locator("#proposals li").filter({ hasText: "Hidden" });
  await expect(only).toContainText("Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task).");
  await expect(only.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  await expect(only.getByRole("button", { name: "Từ chối" })).toHaveCount(1);
  // a proposal without the flag still has both buttons
  await expect(page.locator("#proposals li").filter({ hasText: "Fix login" }).getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(1);
  // the rejection works with the PIN alone
  await only.getByRole("button", { name: "Từ chối" }).click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã từ chối.");
  expect(h.decided).toEqual([{ kind: "proposal", id: "rq-3", approve: false, pin: "482913" }]);
  // the host refuses an approval of a proposal the page thought it could approve: the page says so and does not show a success
  await page.locator("#proposals li").filter({ hasText: "Fix login" }).getByRole("button", { name: "Duyệt", exact: true }).click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task).");
  await expect(page.locator("#decide-done")).toHaveClass(/failed/);
  await expect(page.locator("#decide-form")).toBeHidden();
});

test("Phone page: a 409 profile_changed says the profile changed, reloads the overview, and the next approval sends the new revision", async ({ page }) => {
  const h = hostOf({ proposals: [fromDiscord] }, (b) =>
    b.profileRev !== "rev-2" ? [409, { error: "changed", code: "profile_changed" }] : [200, { message: "Đã tạo task tk-9. Chưa chạy.", state: "approved" }],
  );
  await overviewTab(page, h);
  const li = page.locator("#proposals li");
  await li.getByRole("button", { name: "Duyệt", exact: true }).click();
  // the profile is saved in the app while the PIN form is open
  h.overview = { ...h.overview, profileRev: "rev-2" };
  const before = h.calls.filter((c) => c === "GET /v1/overview").length;
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Hồ sơ chạy đã đổi; xem lại đề xuất.");
  await expect(page.locator("#decide-done")).toHaveClass(/failed/);
  await expect.poll(() => h.calls.filter((c) => c === "GET /v1/overview").length).toBeGreaterThan(before);
  // nothing was made; the proposal is still there, and approving it again sends the revision of the reloaded overview
  await expect(li).toHaveCount(1);
  await li.getByRole("button", { name: "Duyệt", exact: true }).click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã tạo task tk-9. Chưa chạy.");
  expect(h.decided?.map((d) => d.profileRev)).toEqual(["rev-1", "rev-2"]);
});

test("Phone page: installed, the service worker keeps only the page's own files, and the page still opens and says so when the machine is off", async ({
  page,
}) => {
  // a real server on 127.0.0.1 (a secure context, as https behind tailscale serve is): a service worker does not run on a routed origin
  const files: Record<string, [string, string]> = {
    ...FILES,
    "/sw.js": ["sw.js", "text/javascript; charset=utf-8"],
    "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
    "/icon-192.png": ["icon-192.png", "image/png"],
    "/icon-512.png": ["../icons/icon.png", "image/png"],
  };
  // "502": what tailscale serve answers for a host that is not there
  let mode: "ok" | "502" = "ok";
  const server = createServer((req: any, res: any) => {
    const path = new URL(req.url, "http://x").pathname;
    if (mode === "502") {
      res.writeHead(502, { "Content-Type": "text/plain" });
      return res.end("Bad Gateway");
    }
    const f = files[path];
    const headers = {
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    };
    if (f) {
      res.writeHead(200, { ...headers, "Content-Type": f[1] });
      return res.end(readFileSync(`src-tauri/phone-web/${f[0]}`));
    }
    res.writeHead(200, { ...headers, "Content-Type": "application/json" });
    res.end(
      path === "/v1/messages"
        ? JSON.stringify({ messages: [], waiting: false })
        : JSON.stringify({ runs: [], tasks: [], gates: [], proposals: [], canDecide: false, why: "no_pin" }),
    );
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${origin}/`);
    await page.evaluate(() => localStorage.setItem("ikt-phone-token", "iktp_test"));
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.getByRole("button", { name: "Tình hình" }).click();
    await expect(page.locator("#gates")).toContainText("Không có.");
    const kept = await page.evaluate(async () => {
      const all: string[] = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) all.push(new URL(r.url).pathname);
      return all.sort();
    });
    expect(kept).toEqual(["/", "/app.css", "/app.js", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest"]);
    expect(errors).toEqual([]);

    // behind tailscale serve with the host stopped: errors for everything; the kept page opens and the chat says why it is quiet
    mode = "502";
    await page.reload();
    await expect(page.getByRole("button", { name: "Chat" })).toBeVisible();
    await expect(page.locator("#chat-status")).toHaveText("Không kết nối được tới máy. Máy còn bật và có mạng không?");
    const still = await page.evaluate(async () => {
      const c = await caches.open((await caches.keys())[0]);
      return (await (await c.match("/app.js"))?.text())?.includes("serviceWorker");
    });
    expect(still).toBe(true);
    mode = "ok";

    // the machine is off: the page opens from what was kept and says it cannot reach the machine
    const closed = new Promise((ok) => server.close(ok));
    (server as any).closeAllConnections?.();
    await closed;
    await page.reload();
    await expect(page.getByRole("button", { name: "Chat" })).toBeVisible();
    await expect(page.locator("#chat-status")).toHaveText("Không kết nối được tới máy. Máy còn bật và có mạng không?");
    await page.getByRole("button", { name: "Tình hình" }).click();
    await expect(page.locator("#overview-error")).toHaveText("Không kết nối được tới máy. Máy còn bật và có mạng không?");
  } finally {
    (server as any).closeAllConnections?.();
    server.close();
  }
});

// ---- V1-6 (IKE-315): a paired phone closes a Việc. Written from docs/v1-6-phone-close-spec.md sections 3, 5 and 12.6 (the element ids table, the sentences); the `going` wording follows the page (the EM brings 12.6 to it). ----

/** The page's words (12.6) in one place, so a word the EM or PM changes is one edit here. */
const VW = {
  empty: "Không có Việc nào đang làm, chờ duyệt hay chưa giao.",
  nothingToClose: "Chưa có Việc nào đóng được từ đây.",
  cut: "Còn Việc khác không hiện ở đây. Xem đủ trong ikeTerm.",
  error: "Không đọc được danh sách Việc. Xem trong ikeTerm.",
  going: "Còn Lượt giao, quy trình hoặc kế hoạch chưa xong: dừng hoặc chờ xong ở ikeTerm trước khi đóng.",
  closeWord: "Đóng Việc",
};
/** What a row of `items` holds (3.2): these seven keys and no more. */
const viec = (o: Record<string, unknown> = {}) => ({
  id: "it-1",
  key: "VIEC-1",
  title: "Fix login",
  status: "doing",
  rev: 3,
  newest: null,
  going: false,
  ...o,
});
const row = (page: Page, id: string) => page.locator(`#items li.viec[data-id="${id}"]`);
const overviewCalls = (h: Host) => h.calls.filter((c) => c === "GET /v1/overview").length;
/** Page errors and console errors other than the 4xx the test asks for. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}
/** The format characters of `cleanText` (src/lib/viecGive.ts:63, :75) and the control characters: none may be on screen. */
const HIDDEN_CHARS = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\p{Cc}]/u;
/** A later call that surely happens: it is answered after every call the page made before it, so "no overview call" can be read after it. */
const sentinel = (page: Page) =>
  page.evaluate(() => fetch("/v1/messages?after=999999", { headers: { Authorization: "Bearer iktp_test" } }).then((r) => r.status));
const closed =
  (message = "Đã đóng VIEC-12.") =>
  (): [number, unknown] => [200, { message, state: "done" }];

test("Phone page (V1-6 AC11, AC19): each row of the Việc list reads key, title, status and the newest Lượt giao, and nothing else of a Việc", async ({
  page,
}) => {
  const extra = { description: "CANARY-DESC", repo: "/Users/me/CANARY-REPO", labels: ["CANARY-LABEL"], assignee: "CANARY-WHO", costUsd: 9.87 };
  const h = hostOf(
    {
      items: [
        viec({ id: "it-1", key: "VIEC-1", title: "Fix login", status: "doing", newest: { state: "running" }, ...extra }),
        viec({ id: "it-2", key: "VIEC-2", title: "Write docs", status: "review", newest: { state: "succeeded" } }),
        viec({ id: "it-3", key: "VIEC-3", title: "Plan the move", status: "todo", newest: null }),
        viec({ id: "it-4", key: "VIEC-4", title: "Retry build", status: "doing", newest: { state: "failed" } }),
        viec({ id: "it-5", key: "VIEC-5", title: "Fresh one", status: "doing", newest: { state: "new" } }),
        viec({ id: "it-6", key: "VIEC-6", title: "Stopped one", status: "review", newest: { state: "cancelled" } }),
      ],
    },
    closed(),
  );
  const errors = watchErrors(page);
  await overviewTab(page, h);
  await expect(page.locator("#items-section")).toBeVisible();
  await expect(page.locator("#items-section h2")).toHaveText("Việc trên bảng");
  const want: [string, string, string, string][] = [
    ["it-1", "VIEC-1", "Fix login", "Đang làm · Lượt giao: đang chạy"],
    ["it-2", "VIEC-2", "Write docs", "Chờ duyệt · Lượt giao: xong"],
    ["it-3", "VIEC-3", "Plan the move", "Chưa giao · Lượt giao: chưa có"],
    ["it-4", "VIEC-4", "Retry build", "Đang làm · Lượt giao: lỗi"],
    ["it-5", "VIEC-5", "Fresh one", "Đang làm · Lượt giao: mới"],
    ["it-6", "VIEC-6", "Stopped one", "Chờ duyệt · Lượt giao: đã hủy"],
  ];
  // the page does not sort: the host's order is the page's order
  expect(await page.locator("#items li.viec").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.id))).toEqual(want.map((w) => w[0]));
  for (const [id, key, title, state] of want) {
    await expect(row(page, id).locator("span.viec-key")).toHaveText(key);
    await expect(row(page, id).locator("bdi.viec-title")).toHaveText(title);
    await expect(row(page, id).locator("small.viec-state")).toHaveText(state);
  }
  // nothing else of a Việc: the canaries the host sent beyond the seven keys are not on the page
  const text = await page.locator("#items-section").innerText();
  for (const canary of ["CANARY-DESC", "CANARY-REPO", "CANARY-LABEL", "CANARY-WHO", "9.87"]) expect(text).not.toContain(canary);
  expect(errors).toEqual([]);
});

test("Phone page (V1-6 AC11): a title is text only, shown without its format characters, inside a bdi after the key and before the status, and never a link", async ({
  page,
}) => {
  const img = `<img src=x onerror="window.__x=1">`;
  const script = `</li><script>window.__x=1</script>`;
  const long = `${"word ".repeat(39)}end`.padEnd(200, "!").slice(0, 200);
  const every = "a\u00ADb\u200Bc\u200Fd\u202Ae\u202Ef\u2060g\u2064h\u2066i\u206Fj\uFEFFk\u0085l";
  const h = hostOf(
    {
      items: [
        viec({ id: "it-1", key: "VIEC-1", title: img }),
        viec({ id: "it-2", key: "VIEC-2", title: script }),
        viec({ id: "it-3", key: "VIEC-3", title: long }),
        viec({ id: "it-4", key: "VIEC-4", title: "ab\u202Ecd\u200Bef" }),
        viec({ id: "it-5", key: "VIEC-5", title: every }),
        viec({ id: "it-6", key: "VIEC-6", title: "<b>x</b>" }),
        viec({ id: "it-7", key: "VIEC-\u202E7", title: "Key with a format character" }),
      ],
    },
    closed(),
  );
  const errors = watchErrors(page);
  await overviewTab(page, h);
  await expect(page.locator("#items li.viec")).toHaveCount(7);
  // text, never markup: no element is made from a title, no script ran, the page asked for no image
  await expect(page.locator("#items img, #items script, #items b")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  expect(h.calls.filter((c) => c.startsWith("GET /x"))).toEqual([]);
  await expect(row(page, "it-1").locator("bdi.viec-title")).toHaveText(img);
  await expect(row(page, "it-2").locator("bdi.viec-title")).toHaveText(script);
  await expect(row(page, "it-3").locator("bdi.viec-title")).toHaveText(long.trim());
  await expect(row(page, "it-6").locator("bdi.viec-title")).toHaveText("<b>x</b>");
  // the format and control characters are gone, the other characters stay in order
  await expect(row(page, "it-4").locator("bdi.viec-title")).toHaveText("abcdef");
  await expect(row(page, "it-5").locator("bdi.viec-title")).toHaveText("abcdefghijkl");
  await expect(row(page, "it-7").locator("span.viec-key")).toHaveText("VIEC-7");
  for (const t of await page.locator("#items li.viec").evaluateAll((els) => els.map((e) => e.textContent ?? ""))) expect(t).not.toMatch(HIDDEN_CHARS);
  // key, title and status are siblings in that order; the title's element isolates its direction; no row holds a link
  const li = row(page, "it-4");
  expect(
    await li.evaluate((e) => {
      const kids = [...e.children].filter((c) => c.matches(".viec-key, .viec-title, .viec-state"));
      return [kids.length, kids[0]?.matches("span.viec-key"), kids[1]?.matches("bdi.viec-title"), kids[2]?.matches("small.viec-state")];
    }),
  ).toEqual([3, true, true, true]);
  expect(await li.locator("bdi.viec-title").evaluate((e) => getComputedStyle(e).unicodeBidi)).toBe("isolate");
  expect(await li.locator("bdi.viec-title").evaluate((e) => e.children.length)).toBe(0);
  await expect(page.locator("#items a, #items [href]")).toHaveCount(0);
  // the PIN form opened from the row holds the key and the cleaned title as text, with the title in its own bdi
  await row(page, "it-4").locator("button.viec-close").click();
  await expect(page.locator("#decide-what")).toHaveText("Đóng VIEC-4: abcdef");
  await expect(page.locator("#decide-what bdi")).toHaveText("abcdef");
  // the form's own markup has line breaks between its children: only what the page fills in is checked
  expect(await page.locator("#decide-what").evaluate((e) => e.textContent ?? "")).not.toMatch(HIDDEN_CHARS);
  expect(await page.locator("#decide-ok").evaluate((e) => e.textContent ?? "")).not.toMatch(HIDDEN_CHARS);
  await page.locator("#decide-cancel").click();
  await row(page, "it-1").locator("button.viec-close").click();
  await expect(page.locator("#decide-what")).toHaveText(`Đóng VIEC-1: ${img}`);
  await expect(page.locator("#decide-what img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("Phone page (V1-6 AC19): with no Việc at all the section says so in one line and offers nothing", async ({ page }) => {
  const h = hostOf({ items: [] }, closed());
  await overviewTab(page, h);
  await expect(page.locator("#items-section")).toBeVisible();
  await expect(page.locator("#items-empty")).toBeVisible();
  await expect(page.locator("#items-empty")).toHaveText(VW.empty);
  await expect(page.locator("#items li.viec")).toHaveCount(0);
  await expect(page.locator("#items-cut")).toBeHidden();
  await expect(page.locator("#items-error")).toBeHidden();
  await expect(page.locator("button.viec-close")).toHaveCount(0);
});

test("Phone page (V1-6 AC19): only Chưa giao rows are listed read-only, the page says nothing is ready to close, and gives no reason line, with a PIN or without", async ({
  page,
}) => {
  const todo = [
    viec({ id: "it-1", key: "VIEC-1", status: "todo", newest: null }),
    viec({ id: "it-2", key: "VIEC-2", status: "todo", newest: { state: "running" }, going: true }),
  ];
  // no gate and no proposal waits (the reason line is shared with them); canDecide false
  const h = hostOf({ items: todo, canDecide: false, why: "no_pin" }, closed());
  await overviewTab(page, h);
  await expect(page.locator("#items li.viec")).toHaveCount(2);
  await expect(page.locator("#items-empty")).toBeVisible();
  await expect(page.locator("#items-empty")).toHaveText(VW.nothingToClose);
  await expect(page.locator("#decide-note")).toBeHidden();
  await expect(page.locator("button.viec-close")).toHaveCount(0);
  // a Chưa giao row offers nothing, so a going one shows no going line either; its newest state word says "đang chạy"
  await expect(page.locator(".viec-going")).toHaveCount(0);
  await expect(row(page, "it-2").locator("small.viec-state")).toHaveText("Chưa giao · Lượt giao: đang chạy");
  // the same with a PIN set: still no button, still no PIN form
  h.overview = { ...h.overview, canDecide: true, why: null };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#items-empty")).toBeVisible();
  await expect(page.locator("#items-empty")).toHaveText(VW.nothingToClose);
  await expect(page.locator("button.viec-close")).toHaveCount(0);
  await expect(page.locator("#decide-form")).toBeHidden();
});

test("Phone page (V1-6 AC19): Đóng is only on a Đang làm or Chờ duyệt row that is not going; a going row gives the going line; Chưa giao rows stay read-only", async ({
  page,
}) => {
  const h = hostOf(
    {
      items: [
        viec({ id: "it-1", key: "VIEC-1", status: "doing" }),
        viec({ id: "it-2", key: "VIEC-2", status: "review", newest: { state: "succeeded" } }),
        viec({ id: "it-3", key: "VIEC-3", status: "doing", newest: { state: "running" }, going: true }),
        // a run waiting at a stage gate: no lần chạy going, the host still says going (D14)
        viec({ id: "it-4", key: "VIEC-4", status: "review", newest: { state: "succeeded" }, going: true }),
        viec({ id: "it-5", key: "VIEC-5", status: "todo" }),
        viec({ id: "it-6", key: "VIEC-6", status: "todo", newest: { state: "running" }, going: true }),
      ],
    },
    closed(),
  );
  await overviewTab(page, h);
  await expect(page.locator("#items li.viec")).toHaveCount(6);
  for (const id of ["it-1", "it-2"]) {
    await expect(row(page, id).locator("button.viec-close")).toHaveText("Đóng");
    await expect(row(page, id).locator(".viec-going")).toHaveCount(0);
  }
  for (const id of ["it-3", "it-4"]) {
    await expect(row(page, id).locator("button.viec-close")).toHaveCount(0);
    await expect(row(page, id).locator("small.viec-going")).toHaveText(VW.going);
  }
  for (const id of ["it-5", "it-6"]) {
    await expect(row(page, id).locator("button.viec-close")).toHaveCount(0);
    await expect(row(page, id).locator(".viec-going")).toHaveCount(0);
  }
  await expect(page.locator("button.viec-close")).toHaveCount(2);
  // a closable row exists: neither the empty line nor the nothing-to-close line
  await expect(page.locator("#items-empty")).toBeHidden();
  await expect(page.locator("#items-cut")).toBeHidden();
});

test("Phone page (V1-6 AC19): when the phone cannot decide, no row has Đóng, no PIN form opens, and the reason line shows only if a closable row exists", async ({
  page,
}) => {
  const h = hostOf(
    { items: [viec({ id: "it-1", key: "VIEC-1", status: "doing" }), viec({ id: "it-2", key: "VIEC-2", status: "todo" })], canDecide: false, why: "locked" },
    closed(),
  );
  await overviewTab(page, h);
  await expect(page.locator("#items li.viec")).toHaveCount(2);
  await expect(page.locator("button.viec-close")).toHaveCount(0);
  await expect(page.locator("#decide-form")).toBeHidden();
  // a Đang làm row waits, no gate and no proposal: the reason line is the page's own sentence for `why`
  await expect(page.locator("#decide-note")).toBeVisible();
  await expect(page.locator("#decide-note")).toContainText("Duyệt đã bị khóa sau 5 lần sai PIN.");
  // the same for the home network
  h.overview = { ...h.overview, why: "lan" };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#decide-note")).toContainText("Đang ở mạng nội bộ nên không duyệt được ở đây.");
  // only a Chưa giao row left: nothing is offered, so no reason line
  h.overview = { ...h.overview, items: [viec({ id: "it-2", key: "VIEC-2", status: "todo" })] };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#items li.viec")).toHaveCount(1);
  await expect(page.locator("#decide-note")).toBeHidden();
});

test("Phone page (V1-6 AC19): the cut line shows when itemsCut is true and not otherwise", async ({ page }) => {
  const h = hostOf({ items: [viec()], itemsCut: true }, closed());
  await overviewTab(page, h);
  await expect(page.locator("#items-cut")).toBeVisible();
  await expect(page.locator("#items-cut")).toHaveText(VW.cut);
  h.overview = { ...h.overview, itemsCut: false };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#items li.viec")).toHaveCount(1);
  await expect(page.locator("#items-cut")).toBeHidden();
  h.overview = { ...h.overview, itemsCut: undefined };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#items-cut")).toBeHidden();
});

test("Phone page (V1-6 AC19): itemsError with no items shows the section with its one line and no row, and the gates still draw", async ({ page }) => {
  const gate = { id: "gt-1", kind: "before_run", task: "tk-1", title: "Deploy", run: null, stage: null };
  const h = hostOf({ itemsError: true, gates: [gate] }, closed());
  await overviewTab(page, h);
  await expect(page.locator("#items-section")).toBeVisible();
  await expect(page.locator("#items-error")).toBeVisible();
  await expect(page.locator("#items-error")).toHaveText(VW.error);
  await expect(page.locator("#items li.viec")).toHaveCount(0);
  await expect(page.locator("#items-empty")).toBeHidden();
  await expect(page.locator("#items-cut")).toBeHidden();
  await expect(page.locator("#gates")).toContainText("Duyệt trước khi chạy: Deploy");
});

test("Phone page (V1-6 AC19, AC23): a host with no items key (an older host) shows no section and no line, and sends no kind item", async ({ page }) => {
  const gate = { id: "gt-1", kind: "before_run", task: "tk-1", title: "Deploy", run: null, stage: null };
  const h = hostOf({ gates: [gate] }, closed());
  const errors = watchErrors(page);
  await overviewTab(page, h);
  await expect(page.locator("#gates")).toContainText("Duyệt trước khi chạy: Deploy");
  // the new page's markup is there (so this does not pass against the old page), and the section stays hidden
  await expect(page.locator("#items-section")).toHaveCount(1);
  await expect(page.locator("#items-section")).toBeHidden();
  await expect(page.getByText("Việc trên bảng")).toBeHidden();
  for (const w of [VW.empty, VW.nothingToClose, VW.cut, VW.error]) await expect(page.getByText(w)).toBeHidden();
  await expect(page.locator("button.viec-close")).toHaveCount(0);
  expect(h.calls.filter((c) => c.startsWith("POST /v1/decide"))).toEqual([]);
  expect(errors).toEqual([]);
});

test("Phone page (V1-6 AC20): Đóng opens the one PIN form with the key and title, sends one body of exactly five keys as the overview showed them, empties the PIN at once, then reloads", async ({
  page,
}) => {
  const row12 = viec({ id: "it-12", key: "VIEC-12", title: "Ship <b>it</b>", status: "review", rev: 7, newest: { state: "succeeded" } });
  const h = hostOf({ items: [row12, viec({ id: "it-13", key: "VIEC-13", status: "doing", rev: 2 })] }, (b) =>
    b.pin === "482913" ? [200, { message: "Đã đóng VIEC-12.", state: "done" }] : [403, { error: "the PIN is wrong", code: "wrong_pin", left: 4 }],
  );
  await overviewTab(page, h);
  // hold the answer of the host, so what the page does while the request is out can be seen
  let release!: () => void;
  const held = new Promise<void>((ok) => (release = ok));
  await page.route(`${ORIGIN}/v1/decide`, async (r) => {
    await held;
    await r.fallback();
  });
  await row(page, "it-12").locator("button.viec-close").click();
  // the one form, with the key and the title as text, and the close's own word
  await expect(page.locator("#decide-form")).toBeVisible();
  await expect(page.locator("#decide-what")).toHaveText("Đóng VIEC-12: Ship <b>it</b>");
  await expect(page.locator("#decide-what b")).toHaveCount(0);
  await expect(page.locator("#decide-ok")).toHaveText(VW.closeWord);
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  // the PIN leaves the field at once: the request is still held
  await expect(page.getByLabel("PIN")).toHaveValue("");
  expect(h.decided).toEqual([]);
  h.overview = { ...h.overview, items: [viec({ id: "it-13", key: "VIEC-13", status: "doing", rev: 2 })] };
  const before = overviewCalls(h);
  release();
  await expect(page.locator("#decide-done")).toHaveText("Đã đóng VIEC-12.");
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect.poll(() => overviewCalls(h)).toBeGreaterThan(before);
  await expect(page.locator("#items li.viec")).toHaveCount(1);
  await expect(row(page, "it-12")).toHaveCount(0);
  // exactly one body, with the id, status and revision of the row as shown, and no approve
  expect(h.decided).toEqual([{ kind: "item", id: "it-12", shownStatus: "review", shownRev: 7, pin: "482913" }]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain("482913");
  await expect(page.locator("#items b")).toHaveCount(0);
});

test("Phone page (V1-6 AC20): a wrong PIN keeps the item form with the count left, and the right PIN then closes", async ({ page }) => {
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", rev: 7 })] }, (b) =>
    b.pin === "482913" ? [200, { message: "Đã đóng VIEC-12.", state: "done" }] : [403, { error: "x", code: "wrong_pin", left: 2 }],
  );
  await overviewTab(page, h);
  await row(page, "it-12").locator("button.viec-close").click();
  const before = overviewCalls(h);
  await page.getByLabel("PIN").fill("111111");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-error")).toHaveText("PIN sai. Còn 2 lần thử.");
  await expect(page.locator("#decide-form")).toBeVisible();
  await expect(page.getByLabel("PIN")).toHaveValue("");
  expect(overviewCalls(h)).toBe(before);
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã đóng VIEC-12.");
  expect(h.decided?.map((d) => d.pin)).toEqual(["111111", "482913"]);
});

test("Phone page (V1-6 AC20): with the close form open, a tap on the tab and the page becoming visible do not redraw the list, so the revision sent is the one on screen", async ({
  page,
}) => {
  // the revision the host holds moves on to 4 while the form is open; a redraw would put the new row under the form
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", status: "doing", rev: 3 })] }, closed());
  await overviewTab(page, h);
  await row(page, "it-12").locator("button.viec-close").click();
  await expect(page.locator("#decide-form")).toBeVisible();
  h.overview = { ...h.overview, items: [viec({ id: "it-12", key: "VIEC-12", status: "review", rev: 4 })] };
  const before = overviewCalls(h);
  const polled = h.calls.filter((c) => c.startsWith("GET /v1/messages")).length;
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  // the visibility handler asks the chat first, then (unguarded) the overview: wait for the chat call, then let a stray overview call land
  await expect.poll(() => h.calls.filter((c) => c.startsWith("GET /v1/messages")).length).toBeGreaterThan(polled);
  await sentinel(page);
  expect(overviewCalls(h)).toBe(before);
  await expect(page.locator("#decide-form")).toBeVisible();
  await expect(page.locator("#decide-what")).toHaveText("Đóng VIEC-12: Fix login");
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Đang làm");
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã đóng VIEC-12.");
  expect(h.decided).toEqual([{ kind: "item", id: "it-12", shownStatus: "doing", shownRev: 3, pin: "482913" }]);
  // after the close the overview is read again, and the next close is bound to what that showed
  await expect.poll(() => overviewCalls(h)).toBeGreaterThan(before);
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Chờ duyệt");
  await row(page, "it-12").locator("button.viec-close").click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect.poll(() => h.decided?.length).toBe(2);
  expect(h.decided?.[1]).toEqual({ kind: "item", id: "it-12", shownStatus: "review", shownRev: 4, pin: "482913" });
});

test("Phone page (V1-6 AC20): the 10 second refresh runs while the list is shown and stops while the close form is open", async ({ page }) => {
  await page.clock.install();
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", title: "Fix login" })] }, closed());
  await overviewTab(page, h);
  // the first draw is done (the timer is set right after it) before the host's list changes
  await expect(row(page, "it-12").locator("bdi.viec-title")).toHaveText("Fix login");
  // the timer is there: ten seconds later the overview is asked again and the new row is drawn
  h.overview = { ...h.overview, items: [viec({ id: "it-12", key: "VIEC-12", title: "Fix login v2" })] };
  await page.clock.fastForward(10_500);
  await expect(row(page, "it-12").locator("bdi.viec-title")).toHaveText("Fix login v2");
  // the form is open: no refresh, however long the phone waits
  await row(page, "it-12").locator("button.viec-close").click();
  h.overview = { ...h.overview, items: [viec({ id: "it-12", key: "VIEC-12", title: "Fix login v3" })] };
  const before = overviewCalls(h);
  await page.clock.fastForward(60_000);
  await sentinel(page);
  expect(overviewCalls(h)).toBe(before);
  await expect(page.locator("#decide-what")).toHaveText("Đóng VIEC-12: Fix login v2");
});

test("Phone page (V1-6 AC20): an overview fetch in flight when Đóng is tapped does not redraw the row under the form, is not followed by a timer, and the close still carries the row tapped", async ({
  page,
}) => {
  await page.clock.install();
  // the host moves the Việc to Chờ duyệt (rev 4) after the page showed it as Đang làm (rev 3): only the shown pair closes it
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", status: "doing", rev: 3 })] }, (b) =>
    b.shownStatus === "review" && b.shownRev === 4
      ? [200, { message: "Đã đóng VIEC-12.", state: "done" }]
      : [409, { error: "the Việc changed", code: "changed", now: "other" }],
  );
  await overviewTab(page, h);
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Đang làm");
  // hold the host's next overview answer: the timer's fetch is then in the air
  let release!: () => void;
  let gate = Promise.resolve();
  await page.route(`${ORIGIN}/v1/overview`, async (r) => {
    await gate;
    await r.fallback();
  });
  gate = new Promise<void>((ok) => (release = ok));
  const before = overviewCalls(h);
  await page.clock.fastForward(10_500);
  // Đóng is tapped on the row as drawn (rev 3) while the fetch is out
  await row(page, "it-12").locator("button.viec-close").click();
  await expect(page.locator("#decide-form")).toBeVisible();
  h.overview = { ...h.overview, items: [viec({ id: "it-12", key: "VIEC-12", status: "review", rev: 4 })] };
  release();
  await expect.poll(() => overviewCalls(h)).toBe(before + 1);
  await sentinel(page);
  // the answer arrived and was not drawn under the form; no timer was set after it either
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Đang làm");
  await expect(page.locator("#decide-what")).toHaveText("Đóng VIEC-12: Fix login");
  await page.clock.fastForward(11_000);
  await sentinel(page);
  expect(overviewCalls(h)).toBe(before + 1);
  // the PIN goes with the row that was tapped, and the host refuses it as changed
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("VIEC-12 đã đổi. Xem lại danh sách.");
  expect(h.decided).toEqual([{ kind: "item", id: "it-12", shownStatus: "doing", shownRev: 3, pin: "482913" }]);
  // the reload after the refusal shows the row as it is now
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Chờ duyệt");
});

test("Phone page (V1-6 AC20, AC18): a gate's or proposal's form keeps the timer off too: an overview in flight when its button is tapped sets no new refresh", async ({
  page,
}) => {
  await page.clock.install();
  const h = hostOf({ items: [viec()], proposals: [own] }, closed());
  await overviewTab(page, h);
  await expect(page.locator("#proposals li")).toHaveCount(1);
  let release!: () => void;
  let gate = Promise.resolve();
  await page.route(`${ORIGIN}/v1/overview`, async (r) => {
    await gate;
    await r.fallback();
  });
  gate = new Promise<void>((ok) => (release = ok));
  const before = overviewCalls(h);
  await page.clock.fastForward(10_500);
  await page.locator("#proposals li").first().getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.locator("#decide-form")).toBeVisible();
  release();
  await expect.poll(() => overviewCalls(h)).toBe(before + 1);
  await sentinel(page);
  // the answer was drawn (a proposal's form takes the reload) and no timer was set after it while the form is open
  await expect(page.locator("#decide-form")).toBeVisible();
  await page.clock.fastForward(30_000);
  await sentinel(page);
  expect(overviewCalls(h)).toBe(before + 1);
});

test("Phone page (V1-6 AC20): a stale revision is refused by the host's changed and the page says so, closes the form and shows the row as it is now", async ({
  page,
}) => {
  let now = { status: "doing", rev: 3 };
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", ...now })] }, (b) =>
    b.shownRev !== now.rev || b.shownStatus !== now.status
      ? [409, { error: "the Việc changed", code: "changed", now: "other" }]
      : [200, { message: "Đã đóng VIEC-12.", state: "done" }],
  );
  await overviewTab(page, h);
  await row(page, "it-12").locator("button.viec-close").click();
  // the Việc is moved at the Desktop while the form is open
  now = { status: "review", rev: 5 };
  h.overview = { ...h.overview, items: [viec({ id: "it-12", key: "VIEC-12", ...now })] };
  const before = overviewCalls(h);
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("VIEC-12 đã đổi. Xem lại danh sách.");
  await expect(page.locator("#decide-done")).toHaveClass(/failed/);
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect.poll(() => overviewCalls(h)).toBeGreaterThan(before);
  await expect(row(page, "it-12").locator("small.viec-state")).toContainText("Chờ duyệt");
  // the next close carries the new status and revision and passes
  await row(page, "it-12").locator("button.viec-close").click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã đóng VIEC-12.");
  expect(h.decided?.map((d) => [d.shownStatus, d.shownRev])).toEqual([
    ["doing", 3],
    ["review", 5],
  ]);
});

test("Phone page (V1-6 AC20, AC18): a proposal's form is still closed by the reload when the host says locked, also with a Việc list on the page", async ({
  page,
}) => {
  const h = hostOf({ items: [viec()], proposals: [own] }, closed());
  await overviewTab(page, h);
  await expect(page.locator("button.viec-close")).toHaveCount(1);
  await page.locator("#proposals li").first().getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.locator("#decide-form")).toBeVisible();
  h.overview = { ...h.overview, canDecide: false, why: "locked" };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect(page.locator("#decide-note")).toContainText("Duyệt đã bị khóa sau 5 lần sai PIN.");
  await expect(page.locator("button.viec-close")).toHaveCount(0);
});

test("Phone page (V1-6 AC18): the PIN form takes its words from what is asked, and the gate and proposal bodies are the same as before", async ({ page }) => {
  const push = {
    remote: "origin",
    branch: "feat/x",
    newBranch: false,
    base: "main",
    head: "abcdef1234567",
    total: 1,
    commits: [{ hash: "abcdef1", subject: "A change", author: "Ann" }],
    pathsTotal: 1,
    added: 3,
    removed: 1,
    paths: [{ path: "src/a.ts", committed: true, uncommitted: false, ci: false }],
    title: "A change",
    body: "Body",
    stamp: "st-1",
    textHash: "th-1",
  };
  const gate = { id: "gt-1", kind: "before_run", task: "tk-1", title: "Deploy", run: null, stage: null };
  const pushGate = { id: "gt-2", kind: "stage", task: "tk-1", title: "Push it", run: "run-1", stage: "s1", push };
  const h = hostOf({ items: [viec()], gates: [gate, pushGate], proposals: [own] }, () => [200, { message: "ok", state: "approved" }]);
  await overviewTab(page, h);
  const ask = async (li: ReturnType<Page["locator"]>, word: string) => {
    await li.getByRole("button", { name: word, exact: true }).click();
    await page.getByLabel("PIN").fill("482913");
    await page.locator("#decide-ok").click();
    await expect(page.locator("#decide-done")).toHaveText("ok");
  };
  // the item's own word first; it must not leak into the next form
  await row(page, "it-1").locator("button.viec-close").click();
  await expect(page.locator("#decide-ok")).toHaveText(VW.closeWord);
  await page.locator("#decide-cancel").click();
  await page.locator("#proposals li").first().getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(page.locator("#decide-ok")).toHaveText("Duyệt");
  await expect(page.locator("#decide-what")).toHaveText("Duyệt: Tạo task: Fix login");
  await page.locator("#decide-cancel").click();
  await page.locator("#proposals li").first().getByRole("button", { name: "Từ chối", exact: true }).click();
  await expect(page.locator("#decide-ok")).toHaveText("Từ chối");
  await expect(page.locator("#decide-what")).toHaveText("Từ chối: Tạo task: Fix login");
  await page.locator("#decide-cancel").click();
  // bodies: a gate sends kind, id, approve and the PIN; a push gate adds what it showed on approval only
  await ask(page.locator("#gates li").nth(0), "Duyệt");
  await ask(page.locator("#gates li").nth(1), "Duyệt");
  await ask(page.locator("#gates li").nth(1), "Từ chối");
  expect(h.decided).toEqual([
    { kind: "gate", id: "gt-1", approve: true, pin: "482913" },
    { kind: "gate", id: "gt-2", approve: true, pin: "482913", head: "abcdef1234567", stamp: "st-1", textHash: "th-1" },
    { kind: "gate", id: "gt-2", approve: false, pin: "482913" },
  ]);
});

/** The item list with one Đang làm row, VIEC-12, on a host that answers every close with `answer` (set per case). */
function closeCase() {
  let answer: [number, unknown] = [200, { message: "x", state: "done" }];
  const h = hostOf({ items: [viec({ id: "it-12", key: "VIEC-12", rev: 7 })] }, () => answer);
  return { h, set: (a: [number, unknown]) => (answer = a) };
}

test("Phone page (V1-6 AC21): every refusal of a close has its own sentence, told by code and never by the host's words, and the form closes and the overview is asked again", async ({
  page,
}) => {
  const { h, set } = closeCase();
  const errors = watchErrors(page);
  await overviewTab(page, h);
  // `error` is a decoy in each: the page goes by `code`, `now` and the status
  const decoy = "the Việc changed";
  const img = `<img src=x onerror="window.__x=1">`;
  const cases: [string, number, Record<string, unknown>, string, boolean][] = [
    ["changed, now done", 409, { error: decoy, code: "changed", now: "done" }, "VIEC-12 đã xong rồi.", true],
    ["changed, now cancelled", 409, { error: decoy, code: "changed", now: "cancelled" }, "VIEC-12 đã bị hủy trong ikeTerm.", true],
    ["changed, now other", 409, { error: decoy, code: "changed", now: "other" }, "VIEC-12 đã đổi. Xem lại danh sách.", true],
    ["going", 409, { error: decoy, code: "going" }, "VIEC-12 còn Lượt giao, quy trình hoặc kế hoạch chưa xong. Dừng hoặc chờ xong ở ikeTerm trước.", true],
    ["not_found", 404, { error: decoy, code: "not_found" }, "VIEC-12 không còn trên bảng.", true],
    ["not_paired", 403, { error: decoy, code: "not_paired" }, "Máy này không còn được gắn. Gắn lại bằng một mã mới.", true],
    ["not_closable", 400, { error: decoy, code: "not_closable" }, "VIEC-12 không đóng được từ điện thoại: chỉ đóng được Việc Đang làm hoặc Chờ duyệt.", true],
    ["audit", 403, { error: decoy, code: "audit" }, "Host chưa ghi được bản ghi lúc này. Mở ikeTerm rồi thử lại.", true],
    ["checks", 409, { error: decoy, code: "checks" }, "Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng.", true],
    ["closing", 409, { error: decoy, code: "closing" }, "Đang đóng một Việc. Thử lại sau một chút.", true],
    ["lan", 403, { error: decoy, code: "lan" }, "Đang ở mạng nội bộ nên không duyệt được ở đây.", false],
    ["no_pin", 403, { error: decoy, code: "no_pin" }, "Chưa có PIN.", false],
    ["locked", 423, { error: decoy, code: "locked" }, "Duyệt đã bị khóa sau 5 lần sai PIN.", false],
    ["a 400 with no code", 400, { error: 'the body is JSON: {kind: "item", id, shownStatus, shownRev, pin}' }, "Lỗi 400.", true],
    ["a 500 whose error is markup", 500, { error: img }, "Lỗi 500.", true],
  ];
  const wrong: string[] = [];
  for (const [name, status, body, sentence, exact] of cases) {
    set([status, body]);
    const before = overviewCalls(h);
    await row(page, "it-12").locator("button.viec-close").click();
    await page.getByLabel("PIN").fill("482913");
    await page.locator("#decide-ok").click();
    const done = page.locator("#decide-done");
    // the form closes with the refusal; the sentence is read then, and a wrong one is collected so the loop shows all of them
    await expect(page.locator("#decide-form"), name).toBeHidden();
    const said = ((await done.textContent()) ?? "").trim();
    if (exact ? said !== sentence : !said.includes(sentence)) wrong.push(`${name}: ${said}`);
    await expect(done, name).toHaveClass(/failed/);
    await expect.poll(() => overviewCalls(h), name).toBeGreaterThan(before);
    await expect(row(page, "it-12"), name).toHaveCount(1);
  }
  expect(wrong).toEqual([]);
  // not the chat's sentence for a bad body, and the host's markup stayed text
  await expect(page.locator("#decide-done img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("Phone page (V1-6 AC21): a 401 on a close sends the phone back to pairing with the revoked sentence and forgets the token", async ({ page }) => {
  const { h } = closeCase();
  await overviewTab(page, h);
  await row(page, "it-12").locator("button.viec-close").click();
  h.revoked = true;
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.getByLabel("Mã gắn")).toBeVisible();
  await expect(page.locator("#pair-error")).toHaveText("Máy này đã bị thu hồi. Gắn lại bằng một mã mới.");
  await expect(page.locator("#decide-form")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("ikt-phone-token"))).toBeNull();
});

test("Phone page (V1-6 AC23): the new app.js with an old index.html (no #items-section) draws the gates, approves one with the PIN, and throws nothing", async ({
  page,
}) => {
  const markup = readFileSync("src-tauri/phone-web/index.html", "utf8");
  // the markup of the new page has the section; the old one has nothing of it (tested first so this cannot pass against an old page by accident)
  expect(markup).toContain('id="items-section"');
  const old = markup.replace(/<section\b[^>]*\bid="items-section"[\s\S]*?<\/section>/, "");
  expect(old).not.toContain("items-section");
  const gate = { id: "gt-1", kind: "before_run", task: "tk-1", title: "Deploy", run: null, stage: null };
  const h = hostOf({ items: [viec(), viec({ id: "it-2", key: "VIEC-2", status: "todo" })], gates: [gate], proposals: [own] }, () => [
    200,
    { message: "Đã duyệt.", state: "approved" },
  ]);
  const errors = watchErrors(page);
  await host(page, h);
  await page.route(`${ORIGIN}/`, (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: { "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'" },
      body: old,
    }),
  );
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => localStorage.setItem("ikt-phone-token", "iktp_test"));
  await page.reload();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#gates")).toContainText("Duyệt trước khi chạy: Deploy");
  await expect(page.locator("#proposals")).toContainText("Tạo task: Fix login");
  await expect(page.locator("#items-section, #items, li.viec")).toHaveCount(0);
  await page.locator("#gates li").first().getByRole("button", { name: "Duyệt", exact: true }).click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã duyệt.");
  expect(h.decided).toEqual([{ kind: "gate", id: "gt-1", approve: true, pin: "482913" }]);
  expect(errors).toEqual([]);
});

test("Phone page (V1-6 AC23): the new index.html carries hidden on #items-section, so with no script run (an old app.js) no Việc heading shows", async ({
  page,
}) => {
  const h = hostOf({ items: [viec()] }, closed());
  await host(page, h);
  // an app.js that does nothing stands for a script that never touches the section
  await page.route(`${ORIGIN}/app.js`, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: "" }));
  await page.goto(`${ORIGIN}/`);
  expect(await page.locator("#items-section").evaluate((e) => e.hasAttribute("hidden"))).toBe(true);
  // the overview tab is itself hidden in the markup, so show it by hand: the section must still be hidden by its own attribute
  await page.evaluate(() => {
    for (const id of ["pair", "app", "overview"]) (document.getElementById(id) as HTMLElement).hidden = false;
  });
  await expect(page.locator("#items-section")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Việc trên bảng" })).toBeHidden();
});

// V1-7 (IKE-318), docs/v1-7-kill-switch-spec.md AC20 and 12.11: the stop action of the phone page. R2 builds it (`#automatic-section`, `#automatic-stop`,
// `#automatic-line`, the overview key `automatic`, the kind `stop` of /v1/decide), so each test below is `test.fixme` until then: R2 turns a test on by
// writing `test(` for `test.fixme(` and runs it alone. The bodies are written from the contract of 12.11, not from the page.
//   overview:  `automatic?: "running" | "stopped"` (absent on an older host: no section, no line)
//   request:   exactly `{kind: "stop", pin}`; answer 200 `{message, state: "stopped", ended, failed}`
//   words:     button "Dừng việc tự chạy"; form lead "Dừng mọi việc tự chạy của host ..."; ok "Dừng"; stopped line below
const AV = {
  stopWord: "Dừng việc tự chạy",
  lead: "Dừng mọi việc tự chạy của host",
  stoppedLine: "Host đang dừng việc tự chạy. Bật lại trong ikeTerm trên máy tính.",
  said: "Đã dừng việc tự chạy. Đã dừng 2 lần chạy.",
};
const stopped200 =
  (message = AV.said) =>
  (): [number, unknown] => [200, { message, state: "stopped", ended: 2, failed: 0 }];

test("Phone page (V1-7 AC20): a host with no `automatic` key (an older host) shows no stop action and no line, and throws nothing", async ({ page }) => {
  const errors = watchErrors(page);
  const h = hostOf({ items: [viec()] }, stopped200());
  await overviewTab(page, h);
  await expect(page.locator("#items li.viec")).toHaveCount(1);
  await expect(page.locator("#automatic-stop")).toHaveCount(0);
  await expect(page.locator("#automatic-line")).toBeHidden();
  await expect(page.locator("#automatic-section")).toBeHidden();
  expect(errors).toEqual([]);
});

test("Phone page (V1-7 AC20): the new index.html carries hidden on #automatic-section, so with no script run (an old app.js) no stop action shows", async ({
  page,
}) => {
  const h = hostOf({ automatic: "running" }, stopped200());
  await host(page, h);
  await page.route(`${ORIGIN}/app.js`, (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: "" }));
  await page.goto(`${ORIGIN}/`);
  expect(await page.locator("#automatic-section").evaluate((e) => e.hasAttribute("hidden"))).toBe(true);
  await page.evaluate(() => {
    for (const id of ["pair", "app", "overview"]) (document.getElementById(id) as HTMLElement).hidden = false;
  });
  await expect(page.locator("#automatic-section")).toBeHidden();
});

test("Phone page (V1-7 AC20): with the key running and canDecide true it offers the stop; the tap opens the one PIN form with the stop's own words, sends exactly {kind: stop, pin}, empties the PIN at once, then reloads", async ({
  page,
}) => {
  const h = hostOf({ automatic: "running" }, (b) => (b.pin === "482913" ? stopped200()() : [403, { error: "x", code: "wrong_pin", left: 4 }]));
  await overviewTab(page, h);
  await expect(page.locator("#automatic-stop")).toHaveText(AV.stopWord);
  await expect(page.locator("#automatic-line")).toBeHidden();
  let release!: () => void;
  const held = new Promise<void>((ok) => (release = ok));
  await page.route(`${ORIGIN}/v1/decide`, async (r) => {
    await held;
    await r.fallback();
  });
  await page.locator("#automatic-stop").click();
  await expect(page.locator("#decide-form")).toBeVisible();
  await expect(page.locator("#decide-what")).toContainText(AV.lead);
  await expect(page.locator("#decide-ok")).toHaveText("Dừng");
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.getByLabel("PIN")).toHaveValue("");
  expect(h.decided).toEqual([]);
  // the host now says it is stopped: the reload shows one line and no button
  h.overview = { ...h.overview, automatic: "stopped" };
  const before = overviewCalls(h);
  release();
  await expect(page.locator("#decide-done")).toHaveText(AV.said);
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect.poll(() => overviewCalls(h)).toBeGreaterThan(before);
  await expect(page.locator("#automatic-line")).toHaveText(AV.stoppedLine);
  await expect(page.locator("#automatic-stop")).toHaveCount(0);
  expect(h.decided).toEqual([{ kind: "stop", pin: "482913" }]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain("482913");
});

test("Phone page (V1-7 AC20): with the key running and canDecide false the page offers no stop and shows the shared reason line", async ({ page }) => {
  const h = hostOf({ automatic: "running", canDecide: false, why: "locked" }, stopped200());
  await overviewTab(page, h);
  await expect(page.locator("#automatic-stop")).toHaveCount(0);
  await expect(page.locator("#decide-form")).toBeHidden();
  await expect(page.locator("#decide-note")).toBeVisible();
  await expect(page.locator("#decide-note")).toContainText("Duyệt đã bị khóa sau 5 lần sai PIN.");
});

test("Phone page (V1-7 AC20): with the key stopped the page shows one line and no button, whatever canDecide says", async ({ page }) => {
  const h = hostOf({ automatic: "stopped" }, stopped200());
  await overviewTab(page, h);
  await expect(page.locator("#automatic-line")).toHaveText(AV.stoppedLine);
  await expect(page.locator("#automatic-section button")).toHaveCount(0);
  await expect(page.locator("#automatic-stop")).toHaveCount(0);
  h.overview = { ...h.overview, canDecide: false, why: "lan" };
  await page.getByRole("button", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Tình hình" }).click();
  await expect(page.locator("#automatic-line")).toHaveText(AV.stoppedLine);
  await expect(page.locator("#automatic-section button")).toHaveCount(0);
});

test("Phone page (V1-7 AC20): a wrong PIN keeps the stop form with the count left, and the right PIN then stops", async ({ page }) => {
  const h = hostOf({ automatic: "running" }, (b) => (b.pin === "482913" ? stopped200()() : [403, { error: "x", code: "wrong_pin", left: 3 }]));
  await overviewTab(page, h);
  await page.locator("#automatic-stop").click();
  const before = overviewCalls(h);
  await page.getByLabel("PIN").fill("111111");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-error")).toHaveText("PIN sai. Còn 3 lần thử.");
  await expect(page.locator("#decide-form")).toBeVisible();
  await expect(page.getByLabel("PIN")).toHaveValue("");
  expect(overviewCalls(h)).toBe(before);
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText(AV.said);
  expect(h.decided).toEqual([
    { kind: "stop", pin: "111111" },
    { kind: "stop", pin: "482913" },
  ]);
});

test("Phone page (V1-7 AC20): every refusal of the stop closes the form with a sentence of the page's own (never the host's words, never markup) and asks the overview again; the lock and the home network say what V1-6 says", async ({
  page,
}) => {
  const answer: { v: [number, unknown] } = { v: stopped200()() };
  const h = hostOf({ automatic: "running" }, () => answer.v);
  const errors = watchErrors(page);
  await overviewTab(page, h);
  const img = `<img src=x onerror="window.__x=1">`;
  const cases: [string, number, Record<string, unknown>, string | null][] = [
    ["lan", 403, { error: img, code: "lan" }, "Đang ở mạng nội bộ nên không duyệt được ở đây."],
    ["no_pin", 403, { error: img, code: "no_pin" }, "Chưa có PIN."],
    ["locked", 423, { error: img, code: "locked" }, "Duyệt đã bị khóa sau 5 lần sai PIN."],
    ["a 400 with no code", 400, { error: 'the body is JSON: {kind: "stop", pin}' }, "Lỗi 400."],
    // the host's 500 for a stop it could not write: the page's sentence is R2's choice, so only the rules are asserted
    ["500", 500, { error: img }, null],
  ];
  for (const [name, status, body, sentence] of cases) {
    answer.v = [status, body];
    const before = overviewCalls(h);
    await page.locator("#automatic-stop").click();
    await page.getByLabel("PIN").fill("482913");
    await page.locator("#decide-ok").click();
    await expect(page.locator("#decide-form"), name).toBeHidden();
    const done = page.locator("#decide-done");
    await expect(done, name).toHaveClass(/failed/);
    if (sentence) await expect(done, name).toContainText(sentence);
    await expect(done, name).not.toContainText("onerror");
    await expect.poll(() => overviewCalls(h), name).toBeGreaterThan(before);
    await expect(page.locator("#automatic-stop"), name).toHaveCount(1);
  }
  await expect(page.locator("#decide-done img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("Phone page (V1-7 AC20): a 401 on the stop sends the phone back to pairing and forgets the token", async ({ page }) => {
  const h = hostOf({ automatic: "running" }, () => [401, { error: "pair this phone first" }]);
  await overviewTab(page, h);
  await page.locator("#automatic-stop").click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#pair-error")).toContainText("Máy này đã bị thu hồi");
  expect(await page.evaluate(() => localStorage.getItem("ikt-phone-token"))).toBeNull();
});

test("Phone page (V1-7 AC20): with the stop offered, the Việc close form is unchanged: its body still has its five keys and no stop key", async ({ page }) => {
  const h = hostOf({ automatic: "running", items: [viec({ id: "it-12", key: "VIEC-12", rev: 7 })] }, closed());
  await overviewTab(page, h);
  await row(page, "it-12").locator("button.viec-close").click();
  await page.getByLabel("PIN").fill("482913");
  await page.locator("#decide-ok").click();
  await expect(page.locator("#decide-done")).toHaveText("Đã đóng VIEC-12.");
  // the close still sends its five keys, with no stop key beside them
  expect(h.decided).toEqual([{ kind: "item", id: "it-12", shownStatus: "doing", shownRev: 7, pin: "482913" }]);
  await expect(page.locator("#automatic-stop")).toHaveCount(1);
});

// V5-6 (docs/v5-run-canvas-spec.md 16.7, AC69): a phone decides gates too, so it says what a condition passed over before them
test("Phone page (V5-6 AC69): a gate names each stage a condition passed over, as text, says when findings an agent reported decided it, and nothing when there is none", async ({
  page,
}) => {
  const gate = (id: string, more: Record<string, unknown> = {}) => ({ id, kind: "stage", task: "tk-1", title: id, run: "wr-1", stage: "ship", ...more });
  const marked = 'Soát <img src=x onerror="window.ran = true">';
  const push = {
    remote: "https://github.com/acme/app.git",
    branch: "ikt/fix",
    base: "origin/main",
    head: "abc1234def",
    stamp: "stamp-1",
    textHash: "th-0",
    commits: [],
    total: 0,
    paths: [],
    pathsTotal: 0,
    added: 0,
    removed: 0,
    title: "Fix",
    body: "",
  };
  const line = (name: string) => `Đã bỏ qua: ${name} (điều kiện không đúng)`;
  const reported = (name: string) => `Đã bỏ qua: ${name} (điều kiện không đúng, theo số lỗi agent tự báo)`;
  const gates = [
    gate("gt-two", { passedOver: [{ name: "Soát mã", reported: true }, { name: marked }] }),
    gate("gt-push", { passedOver: [{ name: "Quét", reported: true }], push }),
    gate("gt-fixed", { passedOver: [{ name: "Soát" }], checkFix: { deciding: false } }),
    gate("gt-none"),
    gate("gt-empty", { passedOver: [] }),
  ];
  await overviewTab(
    page,
    hostOf({ gates }, () => [200, {}]),
  );
  const items = page.locator("#gates li");
  await expect(items).toHaveCount(5);
  const said = async (n: number) => {
    await expect(items.nth(n).locator(".warn")).toBeVisible();
    // one line for each stage, so the text as it is laid out
    return (await items.nth(n).locator(".warn").innerText()).split("\n");
  };
  expect(await said(0)).toEqual([reported("Soát mã"), line(marked)]);
  expect(await said(1)).toEqual([reported("Quét")]);
  expect(await said(2)).toEqual([line("Soát"), "Người sửa đã đổi tệp sau khi các bước chạy xong."]);
  for (const n of [3, 4]) await expect(items.nth(n).locator(".warn")).toHaveCount(0);
  // a name with markup in it is its letters: no element of it, and nothing of it ran
  await expect(page.locator("#gates img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { ran?: boolean }).ran)).toBeUndefined();
});
