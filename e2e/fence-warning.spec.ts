import { expect, test, type Locator, type Page } from "@playwright/test";
import { callsTo, installTauri, setFake, type Fake } from "./mock";

/** IKE-452: where agent runs start unfenced, the warning says what that means and offers "Chỉ chạy khi có hàng rào". */

const H1 = { id: "h1", name: "build-01", destination: "me@build-01" };
const OPEN = "Lần chạy agent không có hàng rào: Bash đọc và sửa được mọi tệp của bạn.";
const REFUSED = "Host sẽ từ chối mọi lần chạy tác tử cho tới khi có hàng rào.";
const BUTTON = "Chỉ chạy khi có hàng rào";

async function agentSettings(page: Page, fake: Record<string, unknown>, [settings, sections] = ["Cài đặt", "Mục cài đặt"]) {
  await installTauri(page, fake as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: settings, exact: true }).click();
  const region = page.getByRole("region", { name: settings });
  await region.getByRole("navigation", { name: sections }).getByRole("button", { name: "Agent", exact: true }).click();
  return region;
}
const button = (warning: Locator) => warning.getByRole("button", { name: BUTTON });
const sent = async (page: Page) => (await callsTo(page, "sandbox_set")).map((c) => c.args as Record<string, unknown>);

for (const missing of ["windows", "bubblewrap"])
  for (const [where, host] of [
    ["this machine", undefined],
    ["a remote host", "h1"],
  ] as const)
    test(`IKE-452: ${missing} on ${where}: the warning says what unfenced means, and one press turns the switch on there`, async ({ page }) => {
      const settings = await agentSettings(page, { hosts: [H1], sandbox: { missing, domains: ["a.example"], allowUnfenced: true } });
      if (host) {
        await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
        await page.getByRole("option", { name: "build-01" }).click();
      }
      const warning = settings.getByTestId("sandbox-unfenced");
      await expect(warning).toContainText(OPEN);
      // the sentence comes first, then the reason as before
      expect((await warning.innerText()).startsWith(OPEN)).toBe(true);
      await button(warning).focus();
      await page.keyboard.press("Enter");
      await expect(warning).toContainText(REFUSED);
      await expect(warning).not.toContainText(OPEN);
      await expect(button(warning)).toHaveCount(0);
      await expect(warning).toBeFocused();
      await expect(settings.getByRole("switch", { name: BUTTON })).toBeChecked();
      const writes = await sent(page);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({ onlyFenced: true, off: false, domains: ["a.example"], allowUnfenced: true });
      expect(writes[0].hostId).toBe(host);
      // the read before the write is of the same host, or this machine's choice would be copied to another
      expect(((await callsTo(page, "sandbox_get")).at(-1)!.args as { hostId?: string }).hostId).toBe(host);
    });

test("IKE-452: the press keeps what was saved since the warning was read", async ({ page }) => {
  const settings = await agentSettings(page, { sandbox: { missing: "bubblewrap", domains: ["old.example"] } });
  const warning = settings.getByTestId("sandbox-unfenced");
  await expect(warning).toContainText(OPEN);
  await setFake(page, { sandbox: { missing: "bubblewrap", domains: ["new.example"] } });
  await button(warning).click();
  await expect(warning).toContainText(REFUSED);
  expect((await sent(page)).at(-1)!.domains).toEqual(["new.example"]);
});

test("IKE-452: a refused write shows its error, and the press can be tried again", async ({ page }) => {
  const settings = await agentSettings(page, { sandbox: { missing: "bubblewrap" } });
  const warning = settings.getByTestId("sandbox-unfenced");
  await setFake(page, { hostFault: { local: { sandbox_set: { error: "host refused the write" } } } });
  await button(warning).click();
  await expect(warning).toContainText("host refused the write");
  await expect(warning).toContainText(OPEN);
  await expect(button(warning)).toBeEnabled();
  await setFake(page, { hostFault: {} });
  await button(warning).click();
  await expect(warning).toContainText(REFUSED);
});

test("IKE-452: the owner's own switch-off says it too", async ({ page }) => {
  const settings = await agentSettings(page, { hosts: [H1], sandbox: { off: true } });
  await expect(settings.getByTestId("sandbox-unfenced")).toContainText(OPEN);
  // turned off by the owner: the way back is the Sandbox switch, and the button would refuse every run
  await expect(button(settings.getByTestId("sandbox-unfenced"))).toHaveCount(0);
});

test("IKE-452: userns says the commands do not run, not that a run is unfenced, and still offers the switch", async ({ page }) => {
  const settings = await agentSettings(page, { hosts: [H1], sandbox: { missing: "userns" } });
  const warning = settings.getByTestId("sandbox-unfenced");
  await expect(warning).toContainText("Lệnh Bash của agent không chạy được trên máy này.");
  expect((await warning.innerText()).startsWith("Lệnh Bash")).toBe(true);
  await expect(warning).not.toContainText(OPEN);
  await expect(warning).not.toContainText("cổng duyệt không chặn được");
  await expect(warning).toContainText("Máy này vẫn coi lần chạy agent là không có hàng rào: MCP server và hook chạy ngoài sandbox.");
  // the other host is called a host
  await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(warning).toContainText("Host này vẫn coi lần chạy agent là không có hàng rào");
  await button(warning).click();
  await expect(warning).toContainText(REFUSED);
});

test("IKE-452: the same warning above a start form has the button, and then says the host refuses the run", async ({ page }) => {
  await installTauri(page, { sandbox: { missing: "windows" } } as unknown as Fake);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Task", exact: true }).click();
  await page.getByTestId("host-tasks").getByRole("button", { name: "Task mới" }).click();
  const warning = page.getByRole("dialog").getByTestId("sandbox-warning");
  await expect(warning).toContainText(OPEN);
  await button(warning).click();
  await expect(warning).toContainText("Host sẽ từ chối lần chạy này");
  await expect(warning).not.toContainText(OPEN);
  expect(await sent(page)).toHaveLength(1);
});

// what the card says a run's Bash can reach: the home folder, the tokens, the records. The risk to the host's own files stays on `userns`:
// the host still counts the run unfenced, and runs from before may have changed them.
const REACHES = ["sandbox-read-open", "secret-store-unfenced", "record-keep-open"];
for (const [missing, count] of [
  ["bubblewrap", 1],
  ["userns", 0],
] as const)
  test(`IKE-452: with ${missing} the card ${count ? "says" : "does not say"} what a run's Bash can reach`, async ({ page }) => {
    const settings = await agentSettings(page, { sandbox: { missing }, records: { local: {} }, secretStore: { local: { kind: "keychain", pending: 0 } } });
    await expect(settings.getByTestId("sandbox-unfenced")).toBeVisible();
    await expect(settings.getByRole("switch", { name: BUTTON })).toBeVisible();
    // the token line is read on its own: its row has answered before an absence means anything
    await expect(settings.getByText("Token của máy này nằm trong kho khóa của hệ thống.")).toBeVisible();
    for (const id of REACHES) await expect(settings.getByTestId(id), id).toHaveCount(count);
    await expect(settings.getByTestId("residual-risk")).toHaveCount(1);
  });

test("IKE-452: after the press a box still as saved shows what is saved now, an edited box is kept", async ({ page }) => {
  const settings = await agentSettings(page, { sandbox: { missing: "bubblewrap", domains: ["old.example"], envExtra: ["OLD"] } });
  const domains = settings.getByRole("textbox", { name: "Domain được ra mạng" });
  const env = settings.getByRole("textbox", { name: "Biến môi trường được truyền" });
  await expect(domains).toHaveValue("old.example");
  await env.fill("MINE");
  await setFake(page, { sandbox: { missing: "bubblewrap", domains: ["new.example"], envExtra: ["THEIRS"] } });
  await button(settings.getByTestId("sandbox-unfenced")).click();
  await expect(domains).toHaveValue("new.example");
  await expect(env).toHaveValue("MINE");
});

test("IKE-452: the card's switches wait while the warning sends", async ({ page }) => {
  const settings = await agentSettings(page, { sandbox: { missing: "bubblewrap" } });
  const switches = ["#sandbox-on", "#sandbox-only-fenced", "#sandbox-allow-unfenced"].map((id) => settings.locator(id));
  for (const s of switches) await expect(s).toBeEnabled();
  await setFake(page, { hostFault: { local: { sandbox_set: { delayMs: 4000 } } } });
  await button(settings.getByTestId("sandbox-unfenced")).click();
  for (const s of switches) await expect(s).toBeDisabled();
  await expect(settings.getByTestId("sandbox-unfenced")).toContainText(REFUSED, { timeout: 15_000 });
  for (const s of switches) await expect(s).toBeEnabled();
});

test("IKE-452: in English", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("iketerm.lang", "en"));
  const settings = await agentSettings(page, { sandbox: { missing: "bubblewrap" } }, ["Settings", "Settings sections"]);
  const warning = settings.getByTestId("sandbox-unfenced");
  await expect(warning).toContainText("Agent runs are not fenced: Bash can read and change all your files.");
  await expect(warning.getByRole("button", { name: "Only run when fenced" })).toBeVisible();
});

/** IKE-489: every write of the sandbox card reads the saved choice just before, changes only what was pressed, and keeps unsaved edits. */
const LOADED = { domains: ["a.example"], envExtra: ["A"], readExtra: ["/a"] };
// what another window saved after this card was read
const ELSEWHERE = { onlyFenced: true, allowUnfenced: true, domains: ["b.example"], envExtra: ["B"], readExtra: ["/b"] };
const BOX = { domains: "Domain được ra mạng", envExtra: "Biến môi trường được truyền", readExtra: "Thư mục run được đọc thêm" };
type Field = keyof typeof BOX;

async function card(page: Page) {
  const settings = await agentSettings(page, { hosts: [H1], sandbox: LOADED });
  await expect(settings.getByRole("textbox", { name: BOX.domains })).toHaveValue("a.example");
  return settings;
}
type Card = Locator;
const box = (settings: Card, field: Field) => settings.getByRole("textbox", { name: BOX[field] });

const saveBox = (field: Field, text: string, button: string) => async (settings: Card) => {
  await box(settings, field).fill(text);
  await settings.getByRole("button", { name: button, exact: true }).click();
};
const PRESSES: [string, Record<string, unknown>, (settings: Card, page: Page) => Promise<void>][] = [
  [
    "the Sandbox switch",
    { off: true },
    async (settings, page) => {
      await settings.locator("#sandbox-on").click();
      await page.getByRole("dialog").getByRole("button", { name: "Tắt", exact: true }).click();
    },
  ],
  ["the fenced-only switch", { onlyFenced: true }, (settings) => settings.locator("#sandbox-only-fenced").click()],
  ["the unattended switch", { allowUnfenced: true }, (settings) => settings.locator("#sandbox-allow-unfenced").click()],
  ["the domain list", { domains: ["c.example"] }, saveBox("domains", "c.example", "Lưu danh sách")],
  ["the variables", { envExtra: ["C"] }, saveBox("envExtra", "C", "Lưu biến")],
  ["the folders", { readExtra: ["/c"] }, saveBox("readExtra", "/c", "Lưu thư mục")],
];

for (const [what, change, press] of PRESSES)
  test(`IKE-489: ${what} changes only itself in what is saved now, and an unsaved edit elsewhere stays`, async ({ page }) => {
    const settings = await card(page);
    const pressed = Object.keys(change)[0];
    // one box edited and not saved, the others as they were read
    const [edited, ...untouched] = (Object.keys(BOX) as Field[]).filter((f) => f !== pressed);
    await box(settings, edited).fill("mine");
    await setFake(page, { sandbox: ELSEWHERE } as unknown as Fake);
    await press(settings, page);
    await expect.poll(async () => (await sent(page)).length).toBe(1);
    expect((await sent(page))[0]).toEqual({ off: false, ...ELSEWHERE, ...change });
    await expect(box(settings, edited)).toHaveValue("mine");
    for (const field of untouched) await expect(box(settings, field)).toHaveValue(ELSEWHERE[field].join("\n"));
    if (pressed in BOX) await expect(box(settings, pressed as Field)).toHaveValue((change[pressed] as string[]).join("\n"));
  });

test("IKE-489: what is typed while a box is being saved stays, and the host cannot be changed meanwhile", async ({ page }) => {
  const settings = await card(page);
  await setFake(page, { hostFault: { local: { sandbox_set: { delayMs: 3000 } } } });
  await saveBox("domains", "c.example", "Lưu danh sách")(settings);
  const picker = settings.getByRole("combobox", { name: "Máy", exact: true });
  await expect(picker).toBeDisabled();
  await box(settings, "domains").fill("typed meanwhile");
  await expect(picker).toBeEnabled({ timeout: 15000 });
  await expect(box(settings, "domains")).toHaveValue("typed meanwhile");
});

test("IKE-489: when the read before a write fails, nothing is written, the error shows and the edit stays", async ({ page }) => {
  const settings = await card(page);
  await box(settings, "envExtra").fill("mine");
  await setFake(page, { hostFault: { local: { sandbox_get: { error: "host did not answer" } } } });
  await settings.locator("#sandbox-only-fenced").click();
  await expect(settings.getByText("host did not answer")).toBeVisible();
  expect(await sent(page)).toHaveLength(0);
  await expect(box(settings, "envExtra")).toHaveValue("mine");
  await expect(settings.locator("#sandbox-only-fenced")).toBeEnabled();
});

test("IKE-489: a write on a remote host reads that host first", async ({ page }) => {
  const settings = await card(page);
  await settings.getByRole("combobox", { name: "Máy", exact: true }).click();
  await page.getByRole("option", { name: "build-01" }).click();
  await expect(box(settings, "domains")).toHaveValue("a.example");
  await setFake(page, { sandbox: ELSEWHERE } as unknown as Fake);
  const reads = async () => (await callsTo(page, "sandbox_get")).filter((c) => (c.args as { hostId?: string }).hostId === "h1").length;
  const before = await reads();
  await settings.locator("#sandbox-only-fenced").click();
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  expect((await sent(page))[0].hostId).toBe("h1");
  expect((await sent(page))[0]).toMatchObject({ domains: ["b.example"], allowUnfenced: true });
  expect(await reads()).toBeGreaterThan(before);
});
