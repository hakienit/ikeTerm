import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { FRAMES, saveFrame } from "./design-frame";

/**
 * Not a test: IKE-238. Saves the frames of the phone page of FRD 12 (FR-P7), the web page the host serves on its second port
 * (src-tauri/phone-web). The page is served from disk and its calls are answered here, from made-up data. The page is in Vietnamese
 * and dark only, as the real one is: the frames keep it, drawn as a phone (390 px wide) and apart from the canvas's theme switch.
 * Run: `CAPTURE=1 npx playwright test capture-design-phone --workers=1`.
 */
test.skip(!process.env.CAPTURE, "set CAPTURE=1 to regenerate docs/design/frames");
test.use({ viewport: { width: 390, height: 820 }, deviceScaleFactor: 1, locale: "vi-VN" });

const DIR = "src-tauri/phone-web";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

type Overview = { canDecide: boolean; why?: string; unfenced?: string | null; proposals: object[]; gates: object[]; runs: object[]; tasks: object[] };
const overview: Overview = {
  canDecide: true,
  proposals: [
    { id: "p1", kind: "task", title: "Fix the flaky login test", cwd: "~/work/shop", prompt: "The login e2e fails one run in five. Find why and fix it." },
    { id: "p2", kind: "run", workflow: "Ship", ticket: "SHOP-212", cwd: "~/work/shop", how: "read only", task: "Release the cart fix" },
  ],
  gates: [],
  runs: [{ name: "Build · shop", state: "running", progress: { done: 1, total: 3 } }],
  tasks: [{ title: "Update the changelog", state: "done" }],
};
const messages = [
  { id: 1, mine: true, text: "Which runs failed today?" },
  { id: 2, mine: false, text: "One run failed: Build on shop, at stage 2. Want me to propose a retry?" },
];

/** Serves the page from disk and answers what it calls; `token` is the phone's token, kept as the page keeps it. */
async function phone(page: Page, o: { token?: boolean; overview?: Overview } = {}) {
  await page.route("http://phone.test/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body: object) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/v1/messages") return json({ messages, waiting: false });
    if (url.pathname === "/v1/overview") return json(o.overview ?? overview);
    if (url.pathname === "/sw.js" || url.pathname === "/manifest.webmanifest") return route.fulfill({ status: 404, body: "" });
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    return route.fulfill({ contentType: TYPES[extname(file)] ?? "text/plain", body: readFileSync(`${DIR}/${file}`) });
  });
  if (o.token) await page.addInitScript(() => localStorage.setItem("ikt-phone-token", "ikp_demo"));
  await page.goto("http://phone.test/");
}

/** The frame as a phone in the canvas's 1360 px frame, and out of the canvas's theme switch: the page has one dark look. */
function asPhone(id: string) {
  const file = `${FRAMES}/${id}.html`;
  const css = "<style>html{background:#050507}body{max-width:390px !important;border-inline:1px solid #26262e}</style>";
  writeFileSync(file, readFileSync(file, "utf8").replace('<link rel="stylesheet"', `<meta name="theme-fixed" content="1">${css}<link rel="stylesheet"`));
}

test("api.web.page.pair", async ({ page }) => {
  await phone(page);
  await page.locator("#code").fill("482913");
  await page.locator("#name").fill("iPhone");
  await saveFrame(page, "api.web.page.pair", { "FR-P7": page.locator("#pair-form") });
  asPhone("api.web.page.pair");
});

test("api.web.page.chat", async ({ page }) => {
  await phone(page, { token: true });
  await expect(page.locator("#messages li")).toHaveCount(2);
  await saveFrame(page, "api.web.page.chat", { "FR-P7": page.locator("#send-form") });
  asPhone("api.web.page.chat");
});

test("api.web.page.approve", async ({ page }) => {
  await phone(page, { token: true });
  await page.getByRole("button", { name: "Tình hình" }).click();
  await page.getByRole("button", { name: "Duyệt", exact: true }).first().click();
  await saveFrame(page, "api.web.page.approve", { "FR-P7": page.locator("#decide-form") });
  asPhone("api.web.page.approve");
});

test("api.web.page.lan", async ({ page }) => {
  await phone(page, { token: true, overview: { ...overview, canDecide: false, why: "lan" } });
  await page.getByRole("button", { name: "Tình hình" }).click();
  await saveFrame(page, "api.web.page.lan", { "FR-P7": page.locator("#decide-note") });
  asPhone("api.web.page.lan");
});

test("api.web.page.unfenced", async ({ page }) => {
  const unfenced = "This host runs its agents without a fence (the sandbox is off), so an approved step can do what the agent chooses.";
  await phone(page, { token: true, overview: { ...overview, unfenced } });
  await page.getByRole("button", { name: "Tình hình" }).click();
  await saveFrame(page, "api.web.page.unfenced", { "FR-P7": page.locator("#unfenced") });
  asPhone("api.web.page.unfenced");
});

test("api.web.page.locked", async ({ page }) => {
  await phone(page, { token: true, overview: { ...overview, canDecide: false, why: "locked" } });
  await page.getByRole("button", { name: "Tình hình" }).click();
  await saveFrame(page, "api.web.page.locked", { "FR-P7": page.locator("#decide-note") });
  asPhone("api.web.page.locked");
});
