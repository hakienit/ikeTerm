import { test, expect, devices, type Page, type Route } from "@playwright/test";
import { readFileSync } from "node:fs";

// The phone page (Phase 7, D1; src-tauri/phone-web) on a phone-sized screen. The host is played here: the page's files as the host serves them,
// and its JSON paths answered from a little state of the test's own.
test.use({ ...devices["iPhone 13"], browserName: "chromium", locale: "vi-VN" });

const ORIGIN = "http://phone.test";
const FILES: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};

type Host = { code: string; token: string; messages: { id: number; mine: boolean; text: string }[]; waiting: boolean; revoked: boolean; calls: string[] };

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
  expect(errors).toEqual([]);
});
