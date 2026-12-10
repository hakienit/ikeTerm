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
