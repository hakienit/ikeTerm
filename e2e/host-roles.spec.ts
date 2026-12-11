import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// IKE-277 (H5), docs/h5-host-roles-spec.md 8.6: what Settings says when the host has no roles (AC24), how to recover when this Desktop cannot prove
// itself to its host (AC23b), and the text of a refused terminal (AC24).

const key = (publicKey: string, label: string, accepted: boolean) => ({ publicKey, label, accepted, addedAt: "2026-12-07T00:00:00Z" });
const MINE = [key("k1", "Mac", true)];
const DATA = "/Users/me/.iketerm";
const LIST = `${DATA}/desktops.json`;
const KEYFILE = `${DATA}/desktop-keys/local.key`;

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, fake);
  await page.addInitScript(() => localStorage.getItem("iketerm.agentsLayout") ?? localStorage.setItem("iketerm.agentsLayout", "list"));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

/** Settings > Agent, the card "Sandbox và Desktop". */
async function agentSettings(page: Page, fake: Fake) {
  await boot(page, { hostWorkflows: true, wfWorkflows: [], wfRuns: [], ...fake } as Fake);
  await page.getByRole("button", { name: "Cài đặt" }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Agent", exact: true }).click();
  await expect(settings.getByTestId("desktop-keys")).toBeVisible();
  return settings;
}

test("a host with no roles is flagged in Settings with its pid, whatever the Desktop's own state but trusted", async ({ page }) => {
  const states = [
    { state: "accepted", me: "k1", keys: MINE },
    { state: "waiting", me: "k1", keys: [key("k1", "Mac", false)] },
    { state: "failed", message: "key file damaged", me: null, keys: [] },
    { state: "nokey", me: null, keys: [] },
  ];
  for (const s of states) {
    const p = await page.context().newPage();
    const settings = await agentSettings(p, { desktop: { ...s, roles: false, hostPid: 4321 } });
    const note = settings.getByTestId("desktop-no-roles");
    await expect(note, s.state).toBeVisible();
    await expect(note, s.state).toContainText("4321");
    await p.close();
  }
});

test("a host with roles, a Desktop from before H5 and a trusted host show no 'no roles' text", async ({ page }) => {
  for (const desktop of [
    { state: "accepted", me: "k1", keys: MINE, roles: true, hostPid: 4321 },
    { state: "accepted", me: "k1", keys: MINE },
    { state: "trusted", me: "k1", keys: MINE, roles: false, hostPid: 4321 },
  ]) {
    const p = await page.context().newPage();
    const settings = await agentSettings(p, { desktop });
    await expect(settings.getByTestId("desktop-no-roles")).toHaveCount(0);
    await p.close();
  }
});

test("a Desktop whose key is broken gets the recovery with the host pid and both files to remove", async ({ page }) => {
  const settings = await agentSettings(page, {
    desktop: { state: "failed", message: "key file damaged", keys: [], me: null, roles: true, hostPid: 777, resetFiles: [LIST, KEYFILE] },
  });
  await expect(settings.getByTestId("desktop-unaccepted")).toBeVisible();
  const recover = settings.getByTestId("desktop-recover");
  await expect(recover).toBeVisible();
  await expect(recover).toContainText("777");
  await expect(recover).toContainText(LIST);
  await expect(recover).toContainText(KEYFILE);
});

test("a Desktop with no key gets the recovery with the host pid and the one file to remove", async ({ page }) => {
  const settings = await agentSettings(page, { desktop: { state: "nokey", keys: [], me: null, roles: true, hostPid: 778, resetFiles: [LIST] } });
  const recover = settings.getByTestId("desktop-recover");
  await expect(recover).toContainText("778");
  await expect(recover).toContainText(LIST);
  await expect(recover).not.toContainText(KEYFILE);
});

test("a Desktop the host's list does not hold gets the recovery with the host pid and the list to remove", async ({ page }) => {
  const settings = await agentSettings(page, {
    desktop: { state: "waiting", keys: [key("other", "Mac (dev)", true)], me: "k9abcdefgh", roles: true, hostPid: 779, resetFiles: [LIST] },
  });
  const recover = settings.getByTestId("desktop-recover");
  await expect(recover).toContainText("779");
  await expect(recover).toContainText(LIST);
});

test("no recovery is shown when there is no file to remove (a host on another machine) or the Desktop is accepted", async ({ page }) => {
  for (const desktop of [
    { state: "failed", message: "refused", keys: [], me: null, roles: true, hostPid: null, resetFiles: [] },
    { state: "waiting", keys: [], me: "k9abcdefgh", roles: true },
    { state: "accepted", me: "k1", keys: MINE, roles: true, hostPid: 4321, resetFiles: [] },
  ]) {
    const p = await page.context().newPage();
    const settings = await agentSettings(p, { desktop });
    await expect(settings.getByTestId("desktop-recover")).toHaveCount(0);
    await p.close();
  }
});

test("the warning above a run form carries the same recovery", async ({ page }) => {
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf-a", name: "Build", description: "", stages: 1, steps: 1, builtin: false }],
    wfRuns: [],
    desktop: { state: "failed", message: "key file damaged", keys: [], me: null, roles: true, hostPid: 777, resetFiles: [LIST, KEYFILE] },
  } as Fake);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Quy trình", exact: true }).click();
  await page.getByTestId("workflow-runs").getByRole("button", { name: "Chạy quy trình" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("desktop-unaccepted")).toBeVisible();
  const recover = dialog.getByTestId("desktop-recover");
  await expect(recover).toContainText("777");
  await expect(recover).toContainText(LIST);
  await expect(recover).toContainText(KEYFILE);
});

test("a terminal the host refuses to a Desktop it has not accepted shows exactly the text of 8.6", async ({ page }) => {
  await installTauri(page, { spawnRefused: true });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  const rows = page.locator(".xterm-rows").first();
  await expect(rows).toContainText("Desktop này chưa được host nhận: xem Cài đặt › Agent, mục Desktop được nhận.");
  await expect(rows).not.toContainText("Forbidden");
  await expect(rows).not.toContainText("Internal");
});
