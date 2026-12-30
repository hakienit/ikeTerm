import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri, type Fake } from "./mock";

// AC45, AC46: "Xong" while the host measures (docs/v4-quality-gates-spec.md 14.1, 14.2). The question itself (names, "Hủy", "Chạy kiểm tra",
// busy, a Việc whose rev moved) is in checks-part.spec.ts. The mock answers in the host's order; the states are what a test writes in `viec.unmet`.

const NOW = "2026-12-28T09:00:00Z";
const REPO = "/r/app";
const FOLDER = "/w/app/t1";
const CHANGED = "Việc đã đổi; hãy xem lại";
const UNMET = [{ name: "test", state: "failed" }];

const check = { id: "ck-1", name: "test", command: "npm run test", state: "failed", fenced: true, askedAt: NOW, startedAt: NOW, endedAt: NOW, exitCode: 1 };
const list = {
  id: "cl-1",
  repo: REPO,
  checks: [{ name: "test", command: "npm run test", minutes: 10, required: true }],
  prepare: null,
  state: "approved",
  approvedAt: NOW,
};
const item = {
  id: "wi-a",
  key: "VIEC-A",
  type: "task",
  parent: null,
  title: "Title a",
  description: "",
  criteria: "",
  status: "doing",
  rev: 1,
  priority: 0,
  labels: [],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: REPO,
  repoId: REPO,
  decidedBy: "desktop",
  deciderId: "d1",
  decidedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
};
const execution = { id: "e1", attempt: 1, observed: "exited", outcome: "succeeded", runPhase: null, failure: null, startedAt: NOW, endedAt: NOW };
const card = {
  item,
  newest: { task: "tk-1", state: "succeeded", createdAt: NOW, execution, run: null },
  linked: 1,
  needsYou: false,
  why: [],
  cost: { usd: 0, runs: 1, costed: 0, pruned: 0 },
  pr: null,
};
const task = {
  id: "tk-1",
  title: "Làm tròn",
  prompt: "",
  cwd: FOLDER,
  repo: REPO,
  desired: "active",
  observed: "succeeded",
  createdAt: NOW,
  updatedAt: NOW,
  legacy: null,
};
const world = (unmet: unknown[] = UNMET) => ({
  viec: { cards: [card], unmet: { "wi-a": unmet } },
  hostTasks: [task],
  columnRules: true,
  rules: [],
  checkLists: {
    local: {
      canFence: true,
      lists: [list],
      results: { [FOLDER]: { repo: REPO, list, checks: [{ name: "test", required: true, run: check }], prepare: null } },
    },
  },
});

/** The Việc board of the repo. The clock is installed so that `runFor` can jump ahead; it also runs on by itself. */
async function boot(page: Page, fake: unknown = world()) {
  await page.clock.install({ time: new Date(NOW) });
  await installTauri(page, fake as Fake);
  await page.addInitScript((repo) => {
    localStorage.setItem("iketerm.agentsLayout", "tasks");
    localStorage.setItem("iketerm.tasksLayout", "board");
    localStorage.setItem("iketerm.viecSeen", "1");
    localStorage.setItem("iketerm.viecView", JSON.stringify({ mode: "board", repo }));
  }, REPO);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByTestId("viec-card").first()).toBeVisible({ timeout: 15000 });
}
async function pressDone(page: Page) {
  await page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true }).click();
  await page.getByRole("menuitem", { name: "Xong", exact: true }).click();
}
const question = (page: Page) => page.getByTestId("close-unmet-dialog");
const override = (page: Page) => question(page).getByRole("button", { name: "Đóng dù chưa đạt" });
const refusal = (page: Page) => page.getByTestId("viec-refusal");
const closing = (page: Page) => page.getByTestId("viec-card").getByText("Đang đóng…");
const calls = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;
/** The host takes `ms` to measure, from the next close on. */
const measures = (page: Page, ms: number) => page.evaluate((n) => void ((window as any).__fake.state.viec.closeMs = n), ms);
const status = (page: Page) => page.evaluate(() => (window as any).__fake.state.viec.cards[0].item.status as string);

/** What happens elsewhere while the host measures. Run in the page, on the fake's state. */
const MEANWHILE: Record<string, (s: any) => void> = {
  "a check's result": (s) => (s.checkLists.local.results["/w/app/t1"].checks[0].run.id = "ck-2"),
  "the check list": (s) => (s.checkLists.local.lists[0].approvedAt = "2026-12-28T09:00:01Z"),
  "the newest Lượt giao": (s) => (s.viec.cards[0].newest.task = "tk-2"),
  "the Việc's repo": (s) => (s.viec.cards[0].item.repo = "/r/other"),
};
const meanwhile = (page: Page, what: string) => page.evaluate(`(${MEANWHILE[what].toString()})(window.__fake.state)`);

for (const what of Object.keys(MEANWHILE)) {
  test(`AC45: ${what} changed while the host measures closes the question, with the host's sentence and the Việc still open`, async ({ page }) => {
    await boot(page);
    await pressDone(page);
    await expect(question(page)).toBeVisible();
    await measures(page, 3000);
    await override(page).click();
    await expect(question(page).getByRole("button", { name: "Đang đóng…" })).toBeDisabled();
    await meanwhile(page, what);
    await page.clock.runFor(3000);
    await expect(refusal(page)).toContainText(CHANGED);
    await expect(question(page)).toHaveCount(0);
    expect(await status(page)).toBe("doing");
    expect(await calls(page, "host_item_close")).toBe(2);
  });
}

test("AC45: a result that changes while a passing Việc is measured refuses the close, and nothing is asked", async ({ page }) => {
  await boot(page, world([]));
  await measures(page, 3000);
  await pressDone(page);
  await expect(closing(page)).toBeVisible();
  await meanwhile(page, "a check's result");
  await page.clock.runFor(3000);
  await expect(refusal(page)).toContainText(CHANGED);
  await expect(question(page)).toHaveCount(0);
  expect(await status(page)).toBe("doing");
  expect(await calls(page, "host_check_unmet")).toBe(0);
});

test("AC45: a lần chạy that starts while the question stands is refused with stop it first, and the question goes", async ({ page }) => {
  await boot(page);
  await pressDone(page);
  await expect(question(page)).toBeVisible();
  await page.evaluate(() => void ((window as any).__fake.state.viec.cards[0].newest.execution.observed = "running"));
  await override(page).click();
  await expect(refusal(page)).toContainText("dừng Lượt giao trước");
  await expect(question(page)).toHaveCount(0);
  expect(await status(page)).toBe("doing");
});

test("AC45: a Xong answered while the column settings are open waits for them to be closed", async ({ page }) => {
  await boot(page);
  await measures(page, 5000);
  await pressDone(page);
  await expect(closing(page)).toBeVisible();
  await page.getByTestId("viec-columns-edit").click();
  const columns = page.getByRole("dialog", { name: /^Cột của repo/ });
  const name = columns.getByRole("textbox", { name: "Tên cột Chưa giao" });
  await name.fill("Sẵn sàng");
  await page.clock.runFor(5000);
  await expect.poll(() => calls(page, "host_check_unmet")).toBeGreaterThan(0);
  await page.clock.runFor(500);
  await expect(question(page)).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Sẵn sàng");
  await columns.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(columns).toHaveCount(0);
  await expect(question(page)).toBeVisible();
});

const mark = (page: Page) => page.getByTestId("viec-card").getByText("Chưa đóng, đang chờ hỏi bạn");
/** "Xong" on a host that takes 5 s: what the test does next happens before the answer. */
async function pressSlowDone(page: Page) {
  await measures(page, 5000);
  await pressDone(page);
  await expect(closing(page)).toBeVisible();
  // the menu gives the focus back a moment after it closes: what the test focuses must come after that
  await expect(page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true })).toBeFocused();
}
/** The host has answered, and the page has had the time to act on it. */
async function answered(page: Page) {
  await page.clock.runFor(5000);
  await expect.poll(() => calls(page, "host_check_unmet")).toBeGreaterThan(0);
  await page.clock.runFor(500);
  await page.waitForTimeout(200);
}

test("AC45: a Xong answered while a quick action is typed takes neither the keys nor the Việc, and asks once the field is left", async ({ page }) => {
  await boot(page);
  await page.getByRole("button", { name: "Thao tác nhanh" }).click();
  const panel = page.getByRole("complementary", { name: "Thao tác nhanh" });
  await panel.getByRole("button", { name: "Thêm thao tác" }).click();
  const form = panel.getByRole("form", { name: "Thêm thao tác" });
  const name = form.getByLabel("Tên");
  const text = form.locator("#quick-text");
  await pressSlowDone(page);
  await name.click();
  await name.fill("Dọn");
  await answered(page);
  await expect(question(page)).toHaveCount(0);
  await expect(mark(page)).toBeVisible();
  await page.keyboard.type(" bộ h");
  await expect(name).toHaveValue("Dọn bộ h");
  // from one field straight to another: still typing
  await text.click();
  await page.keyboard.type("ls -a h");
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await expect(text).toHaveValue("ls -a h");
  // a press on what takes no focus leaves the field at once: nothing opens until the pointer is up
  await panel.getByText("Icon", { exact: true }).hover();
  await page.mouse.down();
  await expect(text).not.toBeFocused();
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await expect(mark(page)).toHaveCount(0);
  expect(await calls(page, "host_item_move")).toBe(0);
  expect(await status(page)).toBe("doing");
});

for (const [what, html, typed] of [
  ["a terminal's hidden textarea", '<textarea class="xterm-helper-textarea" style="position:fixed;left:-9999px"></textarea>', true],
  ["editable text", '<div contenteditable="true">x</div>', true],
  ["a number field", '<input type="number">', true],
  ["a checkbox", '<input type="checkbox">', false],
  ["a radio button", '<input type="radio">', false],
  ["an input button", '<input type="button" value="x">', false],
] as const)
  test(`AC45: with ${what} focused, the question ${typed ? "waits until it is gone" : "comes at once"}`, async ({ page }) => {
    await boot(page);
    await pressSlowDone(page);
    await page.evaluate((h) => {
      document.body.insertAdjacentHTML("beforeend", h);
      const el = document.body.lastElementChild as HTMLElement;
      el.id = "probe";
      el.focus();
    }, html);
    await expect(page.locator("#probe")).toBeFocused();
    await answered(page);
    if (typed) {
      await expect(question(page)).toHaveCount(0);
      // taken off the page while it has the focus
      await page.evaluate(() => document.getElementById("probe")!.remove());
    }
    await expect(question(page)).toBeVisible();
  });

// IKE-478: macOS tells the page of no release when a field's own menu closes. A held button and a `contextmenu` on the field is what the page has
// then. The button is held on the page itself, not on the field: a pressed element that is taken off takes `:active` with it in some runs.
async function fieldMenu(page: Page) {
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div style="position:fixed;top:0;left:100px;z-index:99"><textarea id="probe"></textarea><button>next</button></div>',
    ),
  );
  await page.mouse.move(2, 2);
  await page.mouse.down();
  await page.locator("#probe").focus();
  await page.locator("#probe").dispatchEvent("contextmenu");
}
for (const [what, leave] of [
  ["the field is left by the keyboard", (page: Page) => page.keyboard.press("Tab")],
  [
    "a key is pressed after the field is gone",
    async (page: Page) => {
      await page.evaluate(() => document.getElementById("probe")!.remove());
      await page.waitForTimeout(200);
      await expect(question(page)).toHaveCount(0); // the menu may still be open: no key yet
      await page.keyboard.press("Meta"); // alone it may be the start of a chord
      await page.waitForTimeout(200);
      await expect(question(page)).toHaveCount(0);
      await page.keyboard.press("ArrowDown");
    },
  ],
] as const)
  test(`IKE-478: after a field's own menu the question comes when ${what}, with no move of the mouse`, async ({ page }) => {
    await boot(page);
    await pressSlowDone(page);
    await fieldMenu(page);
    await answered(page);
    await expect(question(page)).toHaveCount(0);
    await leave(page);
    await expect(question(page)).toBeVisible();
  });

for (const [what, asked] of [
  ["an ordinary press", false],
  ["a press on empty app space, where the app shows no menu", true],
] as const)
  test(`IKE-478: a key pressed during ${what} opens nothing under it`, async ({ page }) => {
    await boot(page);
    await pressSlowDone(page);
    await page.mouse.move(2, 2);
    await page.mouse.down();
    if (asked) await page.locator("body").dispatchEvent("contextmenu");
    await answered(page);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(200);
    await expect(question(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(question(page)).toBeVisible();
  });

test("IKE-478: a second button pressed after the field's menu is a press again", async ({ page }) => {
  await boot(page);
  await pressSlowDone(page);
  await fieldMenu(page);
  await answered(page);
  await page.keyboard.press("ArrowDown"); // the menu is gone, and the field is still typed in
  await page.mouse.down({ button: "middle" }); // the left is held: no `pointerdown`
  await page.locator("#probe").blur(); // not taken off: an engine may then drop `:active`
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await page.mouse.up({ button: "middle" });
  await page.mouse.up();
  await expect(question(page)).toBeVisible();
});

/** A second Việc beside VIEC-A, with nothing unmet. */
const twoCards = () => {
  const one = world();
  one.viec.cards.push({ ...card, item: { ...item, id: "wi-b", key: "VIEC-B", title: "Title b" } });
  return one;
};
const otherDone = async (page: Page) => {
  await page.getByRole("button", { name: "Thao tác của VIEC-B", exact: true }).click();
  return page.getByRole("menuitem", { name: "Xong", exact: true });
};

for (const [what, change] of [
  ["closed", (s: any) => (s.viec.cards[0].item.status = "done")],
  ["changed", (s: any) => (s.viec.cards[0].item.rev = 2)],
  ["taken off the board", (s: any) => s.viec.cards.splice(0, 1)],
] as const)
  test(`AC45: a question still waiting is dropped when the Việc is ${what} elsewhere`, async ({ page }) => {
    await boot(page, twoCards());
    await measures(page, 5000);
    await pressDone(page);
    await expect(page.getByText("Đang đóng…")).toBeVisible();
    await page.getByRole("button", { name: "Việc mới…" }).click();
    const form = page.getByTestId("viec-form");
    await page.clock.runFor(5000);
    await expect.poll(() => calls(page, "host_check_unmet")).toBeGreaterThan(0);
    await expect(page.getByText("Chưa đóng, đang chờ hỏi bạn")).toHaveCount(1);
    await page.evaluate(`(${change.toString()})(window.__fake.state)`);
    // the board reads again
    await page.clock.runFor(10_500);
    await expect(page.getByText("Chưa đóng, đang chờ hỏi bạn")).toHaveCount(0);
    await form.getByRole("button", { name: "Hủy", exact: true }).click();
    await expect(form).toHaveCount(0);
    await page.waitForTimeout(200);
    await expect(question(page)).toHaveCount(0);
    await expect(await otherDone(page)).toBeEnabled();
  });

/** The quick actions panel with its new-action form open: two text fields outside the board. */
async function quickForm(page: Page) {
  await page.getByRole("button", { name: "Thao tác nhanh" }).click();
  const panel = page.getByRole("complementary", { name: "Thao tác nhanh" });
  await panel.getByRole("button", { name: "Thêm thao tác" }).click();
  return panel.getByRole("form", { name: "Thêm thao tác" });
}

test("AC45: Xong is off on the other cards while a question waits", async ({ page }) => {
  await boot(page, twoCards());
  const name = (await quickForm(page)).getByLabel("Tên");
  await measures(page, 5000);
  await pressDone(page);
  await expect(page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true })).toBeFocused();
  await name.click();
  await page.clock.runFor(5000);
  await expect(page.getByText("Chưa đóng, đang chờ hỏi bạn")).toBeVisible();
  await expect(await otherDone(page)).toBeDisabled();
});

test("AC45: Tab out of a field opens the question, and the keys after it never reach the card's menu", async ({ page }) => {
  await boot(page);
  const text = (await quickForm(page)).locator("#quick-text");
  await pressSlowDone(page);
  // what Tab reaches from the field
  await text.click();
  await page.keyboard.press("Tab");
  await page.evaluate(() => document.activeElement!.setAttribute("data-probe", ""));
  const next = page.locator("[data-probe]");
  await expect(next).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(text).toBeFocused();
  await answered(page);
  await expect(question(page)).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(question(page)).toHaveCount(0);
  await expect(next).toBeFocused();
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("h");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  expect(await calls(page, "host_item_move")).toBe(0);
  expect(await status(page)).toBe("doing");
});

/** A probe on the page that does nothing when pressed, and takes no focus unless it is a button. */
const probe = (page: Page, html: string) =>
  page.evaluate((h) => {
    document.body.insertAdjacentHTML("beforeend", `<div id="probe" style="position:fixed;bottom:0;left:0;z-index:9999;padding:12px">${h}</div>`);
  }, html);
/** A change of the page, as any read or animation makes one. */
const stir = (page: Page) => page.evaluate(() => void document.body.append(document.createElement("span")));

test("AC45: a pointer already down when the host answers holds the question until it is up", async ({ page }) => {
  await boot(page);
  await pressSlowDone(page);
  await probe(page, "giữ");
  await page.locator("#probe").hover();
  await page.mouse.down();
  await answered(page);
  await stir(page);
  await page.waitForTimeout(100);
  await expect(question(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viec-card")).toBeFocused();
});

test("AC45: a release the page is not told of is seen at the next move", async ({ page }) => {
  await boot(page);
  await pressSlowDone(page);
  await probe(page, "giữ");
  await page.evaluate(() => window.addEventListener("pointerup", (e) => e.stopImmediatePropagation(), true));
  await page.locator("#probe").hover();
  await page.mouse.down();
  await answered(page);
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(question(page)).toHaveCount(0);
  await page.mouse.move(40, 40);
  await expect(question(page)).toBeVisible();
});

test("AC45: a drag under way when the host answers holds the question until it ends", async ({ page }) => {
  await boot(page);
  await pressSlowDone(page);
  await probe(page, '<div draggable="true">kéo</div>');
  await page.evaluate(() => document.addEventListener("dragstart", () => ((window as any).__dragged = true), true));
  await page.locator("#probe div").hover();
  await page.mouse.down();
  await page.mouse.move(120, 300, { steps: 5 });
  await expect.poll(() => page.evaluate(() => (window as any).__dragged)).toBe(true);
  await answered(page);
  // a drag changes the page as it goes
  await stir(page);
  await page.waitForTimeout(100);
  await expect(question(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(question(page)).toBeVisible();
});

test("AC45: with nothing in the way the question comes without a word of waiting", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.body.textContent!.includes("đang chờ hỏi bạn")) (window as any).__said = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  // the mock answers at once, while the card's menu is still leaving
  await pressDone(page);
  await expect(question(page)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__said ?? false)).toBe(false);
  // an answer faster than the closing menu: the question may open before the menu has given the focus back, and then the card takes it
  await page.keyboard.press("Space");
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="viec-card"]:focus, [aria-label="Thao tác của VIEC-A"]:focus')).toHaveCount(1);
});

for (const by of [
  "a quick action saved with Enter after the answer",
  "a quick action saved with Enter before the answer",
  "the new-item form closed with Escape",
] as const)
  test(`AC45: ${by}: the question it leaves gives the focus to the card, and no key reaches the menu`, async ({ page }) => {
    await boot(page);
    const quick = by.startsWith("a quick");
    const early = by.endsWith("before the answer");
    const form = quick ? await quickForm(page) : page.getByTestId("viec-form");
    await pressSlowDone(page);
    if (quick) {
      await form.locator("#quick-text").fill("ls");
      await form.getByLabel("Tên").fill("Dọn");
    } else await page.getByRole("button", { name: "Việc mới…" }).click();
    if (early) await page.keyboard.press("Enter");
    await answered(page);
    if (!early) {
      await expect(question(page)).toHaveCount(0);
      await page.keyboard.press(quick ? "Enter" : "Escape");
    }
    await expect(form).toHaveCount(0);
    await expect(question(page).getByRole("button", { name: "Hủy" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(question(page)).toHaveCount(0);
    await expect(page.getByTestId("viec-card")).toBeFocused();
    await page.keyboard.press("Space");
    await page.waitForTimeout(200);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.keyboard.press("h");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    expect(await calls(page, "host_item_move")).toBe(0);
    expect(await status(page)).toBe("doing");
  });

test("AC45: by keyboard, Esc on the question of a slow host gives the focus back to the menu button, and one Tab reaches it from the card", async ({
  page,
  browserName,
}) => {
  await boot(page);
  await measures(page, 5000);
  const button = page.getByRole("button", { name: "Thao tác của VIEC-A", exact: true });
  await button.press("Enter");
  await page.getByRole("menuitem", { name: "Xong", exact: true }).press("Enter");
  await expect(button).toBeFocused();
  await answered(page);
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.getByTestId("viec-card").focus();
  // WebKit's plain Tab passes over every button (Safari's default); Option+Tab is its walk over them
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(button).toBeFocused();
});

// A check of the mock itself, not of a page: no page sends such a list, and the tests above rest on this order and these words.
test("mock: host_item_close refuses in the host's order, with the host's words", async ({ page }) => {
  await boot(page, world([{ name: "", state: "stale" }, ...UNMET, { name: "lint", state: "never" }]));
  const close = (args: Record<string, unknown>) =>
    page.evaluate(
      (a) =>
        (window as any).__TAURI_INTERNALS__.invoke("host_item_close", { args: a }).then(
          () => "closed",
          (e: any) => `${e.code}: ${e.message}`,
        ),
      { id: "wi-a", shownStatus: "doing", shownRev: 1, ...args },
    );
  const invalid = "invalid_args: danh sách kiểm tra gửi kèm lệnh đóng không hợp lệ";
  const one = { name: "test", state: "failed" };
  // told before the rev is compared
  expect(await close({ shownRev: 9, unmet: Array(11).fill(one) })).toBe(invalid);
  expect(await close({ unmet: [{ name: "x".repeat(41), state: "failed" }] })).toBe(invalid);
  expect(await close({ unmet: [{ name: "test", state: "gone" }] })).toBe(invalid);
  expect(await close({ shownRev: 9 })).toBe(`exists: ${CHANGED}`);
  expect(await close({ shownStatus: "todo", unmet: Array(11).fill(one) })).toBe("invalid_args: Việc không đi từ trạng thái này sang trạng thái kia được");
  expect(await close({ unmet: [{ name: "𝒙".repeat(40), state: "failed" }] })).toBe(
    "gate_required: Chưa đóng được VIEC-A. Kiểm tra chưa đạt: danh sách kiểm tra (Cũ), test (Không đạt), lint (Chưa chạy).",
  );
  const all = [{ name: "", state: "stale" }, one, { name: "lint", state: "never" }];
  /** A close while `what` happens during the measuring. */
  const during = async (unmet: unknown[], what: (s: any) => void) => {
    await measures(page, 3000);
    const answer = close({ unmet });
    await page.evaluate(`(${what.toString()})(window.__fake.state)`);
    await page.clock.runFor(3000);
    return answer;
  };
  const starts = (s: any) => (s.viec.cards[0].newest.execution.observed = "running");
  const stops = () => page.evaluate(() => void ((window as any).__fake.state.viec.cards[0].newest.execution.observed = "exited"));
  // a run that starts meanwhile: the checks are still told first
  expect(await during([one], starts)).toMatch(/^gate_required:/);
  await stops();
  expect(await during(all, starts)).toBe("exists: dừng Lượt giao trước");
  await stops();
  // another folder, a list of another repo and a new copy of the cards change nothing of this Việc
  const elsewhere = (s: any) => {
    s.checkLists.local.results["/w/app/t2"] = { repo: "/r/other", checks: [{ name: "x", run: { id: "ck-9" } }], prepare: null };
    s.checkLists.local.lists.push({ id: "cl-2", repo: "/r/other" });
    s.viec.cards = structuredClone(s.viec.cards);
  };
  expect(await during(all, elsewhere)).toBe("closed");
  expect(await status(page)).toBe("done");
});
