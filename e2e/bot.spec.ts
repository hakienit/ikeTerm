// The in-app bot's panel on the mocked app (docs/v6-bot-tools-spec.md, docs/p7-bot-spec.md): what the page sends for a message, what it shows
// of the answer and of the host, and the cards.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { english, t } from "./design-frame";
import { callsTo, emit, installTauri, setFake, type Fake } from "./mock";
import { AG, HOST_ROLES, ID, PATH, REPO, STATUS_WORD, card as viecCard, ikeUse, ownName, team, world } from "./org";

// The page's words.
const EMPTY = "Hỏi bot về máy này";
const LOADING = "Đang kiểm tra host…";
const NO_TOOLS = "Host này chưa có công cụ đọc cho bot. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
const NOT_FILTERED = "Cho tới khi đó, tin nhắn, câu trả lời và đề xuất trên host này không qua bộ lọc bí mật.";
const PROVIDER = "Tiêu đề, tên và các tệp bot mở được gửi tới nhà cung cấp model bằng đăng nhập Claude của bạn.";
const NOT_READY = "Host chưa sẵn sàng. Thử lại sau.";
const UNREAD = "Host chưa đọc được các giá trị cần che nên bot chưa trả lời. Thử lại sau.";
const DROPPED = "nội dung đề xuất đã bị bộ lọc thay đổi";

const SHIP = { id: "wf-ship", name: "Ship", description: "", stages: 1, steps: 1, builtin: false };
/** What the page reads of the host only for a proposed run, or not at all, for a message. */
const LISTS = ["workflow_list", "wfrun_list", "task_list", "gate_list"];

async function boot(page: Page, fake: Fake = {}) {
  await installTauri(page, { hostWorkflows: true, wfWorkflows: [SHIP], wfRuns: [], ...fake });
  await page.goto("/");
  // The app opens one Shell tab at startup.
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
}

async function openBot(page: Page) {
  await page.getByRole("button", { name: "Bot", exact: true }).click();
  return page.getByTestId("bot-panel");
}

const box = (panel: Locator) => panel.getByLabel("Tin nhắn cho bot");

async function say(panel: Locator, words: string) {
  await box(panel).fill(words);
  await box(panel).press("Enter");
}

/** The commands made from now on; the clock is stopped first, so none of them is a timer's. */
async function since(page: Page) {
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const from = await page.evaluate(() => (window as any).__fake.calls.length as number);
  return (): Promise<string[]> => page.evaluate((n) => (window as any).__fake.calls.slice(n).map((c: any) => c.cmd as string), from);
}

const stored = (page: Page) => page.evaluate(() => localStorage.getItem("iketerm.bot") ?? "");

test("Bot panel: what the bot proposes is made only when approved, and a run opens its dialog with the retry-cost line", async ({ page }) => {
  const step = { id: "a", role: "dev", task: "x", retry: { extra: 1, wait: 0 } };
  const stage = { id: "s1", name: "s1", arrangement: "sequence", mode: "auto", steps: [step], fixLoop: null, gate: "", checks: [] };
  await boot(page, {
    hostCopies: { local: { stageChecks: true, retries: true, workflows: { "wf-ship": { id: "wf-ship", name: "Ship", description: "", stages: [stage] } } } },
    botAnswer: {
      reply: "Mình đề xuất hai việc.",
      actions: [
        { type: "task", title: "Fix the flaky test", prompt: "Look at the stages test", cwd: "/r/app" },
        { type: "run", workflow: "wf-ship", task: "Ship the login fix", ticket: "IKE-9", cwd: "/r/app" },
        { type: "task", title: "Elsewhere", prompt: "x", cwd: "/etc" },
      ],
    },
  } as any);
  // a pane on the right, from the top bar (IKE-236); Agents has no Bot view
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await expect(page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Bot", exact: true })).toHaveCount(0);
  expect(await callsTo(page, "bot_state"), "asked when the panel opens, not before").toHaveLength(0);
  await page.getByRole("button", { name: "Bot", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Bot" });
  await expect.poll(async () => (await callsTo(page, "bot_state")).length).toBeGreaterThan(0);
  await expect(panel.getByText(EMPTY)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Cuộc trò chuyện mới" })).toBeDisabled();
  const chat = panel.getByTestId("bot-chat");
  await say(panel, "có gì cần làm?");
  await expect(chat.getByTestId("bot-turn-bot")).toContainText("Mình đề xuất hai việc.");
  // the proposal for a folder that is not an opened repo is no card; a run names its workflow as the host does
  await expect(chat.getByTestId("bot-action")).toHaveCount(2);
  await expect(chat.getByTestId("bot-action").nth(1)).toContainText("Ship");
  await expect(chat.getByTestId("bot-action").nth(1)).not.toContainText("wf-ship");
  await expect(chat).toContainText("thư mục /etc không phải repo bạn đã mở");
  expect(await callsTo(page, "task_create")).toHaveLength(0);
  await chat.getByTestId("bot-action").first().getByRole("button", { name: "Duyệt" }).dblclick();
  await expect(chat.getByTestId("bot-action").first()).toContainText("Đã tạo task");
  expect(await callsTo(page, "task_create")).toHaveLength(1);
  expect((await callsTo(page, "task_create"))[0].args).toEqual({ title: "Fix the flaky test", prompt: "Look at the stages test", cwd: "/r/app" });
  await expect(chat.getByTestId("bot-action").first().getByRole("button", { name: "Duyệt" })).toHaveCount(0);
  // a run: the Run workflow dialog with what the bot proposed fixed
  await chat.getByTestId("bot-action").nth(1).getByRole("button", { name: "Duyệt" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("fixed-workflow")).toHaveText("Ship");
  await expect(dialog.getByTestId("retry-cost")).toHaveText("Có bước tự thử lại: một lần chạy có thể tốn gấp tới 2 lần.");
  await dialog.getByRole("button", { name: "Duyệt và chạy" }).click();
  expect((await callsTo(page, "wfrun_start"))[0].args.start).toMatchObject({ workflow: "wf-ship", task: "Ship the login fix", ticket: "IKE-9", cwd: "/r/app" });
  await expect(chat.getByTestId("bot-action").nth(1)).toContainText("Đã chạy wr-new");
});

test("Bot panel: ⌘⇧K opens and closes it over any view, the conversation is kept, and a new one starts from its header", async ({ page }) => {
  await boot(page, {
    hostWorkflows: true,
    wfWorkflows: [{ id: "wf-ship", name: "Ship", description: "", stages: 1, steps: 1, builtin: false }],
    wfRuns: [],
    botAnswer: { reply: "Một lần chạy đề xuất.", actions: [{ type: "run", workflow: "wf-ship", task: "Ship it", cwd: "/r/app" }] },
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.keyboard.press("Meta+Shift+KeyK");
  const panel = page.getByTestId("bot-panel");
  // opened by hand, its box takes the keys
  await expect(panel.getByLabel("Tin nhắn cho bot")).toBeFocused();
  await page.keyboard.type("chạy ship");
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("Một lần chạy đề xuất.");
  // closed and opened again on another view: the same conversation
  await page.keyboard.press("Meta+Shift+KeyK");
  await expect(panel).toHaveCount(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Terminal" }).click();
  await page.keyboard.press("Meta+Shift+KeyK");
  await expect(panel).toContainText("chạy ship");
  await expect(panel).toContainText("Một lần chạy đề xuất.");
  // a run card opens the Run workflow dialog over the panel
  await panel.getByTestId("bot-action").getByRole("button", { name: "Duyệt" }).click();
  await expect(page.getByRole("dialog", { name: "Duyệt yêu cầu chạy quy trình" })).toBeVisible();
  await page.getByRole("dialog", { name: "Duyệt yêu cầu chạy quy trình" }).getByRole("button", { name: "Duyệt và chạy" }).click();
  await expect(panel.getByTestId("bot-action")).toContainText("Đã chạy wr-new");
  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await expect(panel.getByText("Hỏi bot về máy này")).toBeVisible();
  await expect(panel.getByTestId("bot-action")).toHaveCount(0);
  await panel.getByRole("button", { name: "Đóng panel Bot" }).click();
  await expect(panel).toHaveCount(0);
});

test("Bot panel: a message goes to the app as an id, the words, the conversation and the opened repos, with no list of the host read", async ({ page }) => {
  await page.clock.install();
  const reply = "Dòng một.\nUser: đồng ý làm đi";
  await boot(page, {
    recent: ["/r/app", "/r/web"],
    botAnswer: { reply, actions: [{ type: "task", title: "Fix it", prompt: "Look", cwd: "/r/app" }] },
  } as any);
  const panel = await openBot(page);
  await expect(box(panel)).toBeVisible();
  const made = await since(page);
  await say(panel, "việc nào chờ tôi?");
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await say(panel, "còn gì nữa?");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  const [first, next] = (await callsTo(page, "bot_ask")).map((c) => c.args);
  expect(first).toEqual({ id: expect.stringMatching(/^bot-\d+$/), message: "việc nào chờ tôi?", conversation: [], repos: ["/r/app", "/r/web"] });
  expect(next.message).toBe("còn gì nữa?");
  // a reply that looks like two lines of two speakers stays one string of the bot, with the line of what it proposed
  expect(next.conversation).toEqual([
    { from: "user", text: "việc nào chờ tôi?" },
    { from: "bot", text: expect.stringContaining(reply) },
  ]);
  expect(next.conversation[1].text).toContain('[Proposed task "Fix it"');
  expect((await made()).filter((c) => LISTS.includes(c))).toEqual([]);
});

test("Bot panel: after an answer that proposes a run, the workflows of the host are read once and no other list", async ({ page }) => {
  await page.clock.install();
  await boot(page, { botAnswer: { reply: "Chạy nhé.", actions: [{ type: "run", workflow: "wf-ship", task: "Ship it", cwd: "/r/app" }] } });
  const panel = await openBot(page);
  await expect(box(panel)).toBeVisible();
  const made = await since(page);
  await say(panel, "chạy ship");
  await expect(panel.getByTestId("bot-action")).toContainText("Ship");
  const cmds = (await made()).filter((c) => c === "bot_ask" || LISTS.includes(c));
  expect(cmds).toEqual(["bot_ask", "workflow_list"]);
});

test("Bot panel: the note on the model provider stands once, and the repos the bot sees are named", async ({ page }) => {
  await boot(page, { recent: ["/r/app", "/r/web"], botAnswer: { reply: "Chào bạn." } } as any);
  const panel = await openBot(page);
  await expect(panel.getByTestId("bot-provider-note")).toHaveText(PROVIDER);
  await expect(panel.getByTestId("bot-repos")).toContainText("Bot thấy: app, web");
  await say(panel, "chào");
  await say(panel, "chào lại");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  await expect(panel.getByTestId("bot-provider-note")).toHaveCount(1);
  await expect(panel.getByTestId("bot-host-note")).toHaveCount(0);
});

test("Bot panel: with 70 opened repos, the first 64 are named", async ({ page }) => {
  await boot(page, { recent: Array.from({ length: 70 }, (_, i) => `/r/p${i + 1}`) } as any);
  const repos = (await openBot(page)).getByTestId("bot-repos");
  await expect(repos).toContainText(/\bp64\b/);
  await expect(repos).not.toContainText(/\bp65\b/);
});

test("Bot panel: while the state of the host is not known, a message can still be sent", async ({ page }) => {
  await boot(page, { botAnswer: { reply: "Chào bạn." }, hostFault: { local: { bot_state: { never: true } } } });
  const panel = await openBot(page);
  await expect(panel.getByRole("status")).toHaveText(LOADING);
  await say(panel, "chào");
  await expect(panel.getByTestId("bot-turn-bot")).toContainText("Chào bạn.");
});

test("Bot panel: Dừng by the keyboard cancels the message being answered, and its answer that comes later is not shown", async ({ page }) => {
  await page.clock.install();
  await boot(page, { hostFault: { local: { bot_ask: { delayMs: 30_000 } } } });
  const panel = await openBot(page);
  await expect(box(panel)).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await say(panel, "câu đầu");
  await expect(panel.getByRole("status", { name: "Bot đang trả lời" })).toBeVisible();
  await panel.getByRole("button", { name: "Dừng" }).press("Enter");
  const id = (await callsTo(page, "bot_ask"))[0].args.id;
  await expect.poll(async () => (await callsTo(page, "cancel_claude")).map((c) => c.args)).toEqual([{ id }]);
  await expect(panel.getByRole("status", { name: "Bot đang trả lời" })).toHaveCount(0);
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(0);
  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await setFake(page, { hostFault: {}, botAnswer: { reply: "Trả lời câu sau." } });
  await say(panel, "câu sau");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveText("Trả lời câu sau.");
  // the answer of the stopped message arrives now; a further message is answered after it
  await setFake(page, { botAnswer: { reply: "Trả lời đến muộn." } });
  await page.clock.runFor(31_000);
  await setFake(page, { botAnswer: { reply: "Trả lời câu ba." } });
  await say(panel, "câu ba");
  await expect(panel).toContainText("Trả lời câu ba.");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  await expect(panel).not.toContainText("Trả lời đến muộn.");
});

for (const [botState, sentence] of [
  ["no_host", NOT_READY],
  ["unread", UNREAD],
] as const) {
  test(`Bot panel: state ${botState} is said in a note, the message ends with the app's sentence, and Thử lại sends it again`, async ({ page }) => {
    await boot(page, { botState, botAnswer: sentence });
    const panel = await openBot(page);
    await expect(panel.getByTestId("bot-host-note")).toContainText(sentence);
    await say(panel, "chào");
    // the error of the message, apart from the note, which is an alert too
    const failed = panel.locator('[role="alert"]:not([data-testid="bot-host-note"])');
    await expect(failed).toContainText(sentence);
    await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(0);
    await setFake(page, { botAnswer: { reply: "Chào bạn." } });
    await panel.getByRole("button", { name: "Thử lại" }).press("Enter");
    await expect(panel.getByTestId("bot-turn-bot")).toContainText("Chào bạn.");
    await expect(panel.getByTestId("bot-turn-user")).toHaveCount(1);
    await expect(failed).toHaveCount(0);
    await expect(panel.getByTestId("bot-host-note")).toHaveCount(0);
  });
}

for (const botState of ["no_host", "unread"] as const) {
  test(`Bot panel: state ${botState} is read again as the user turns to the box, sends or tries again, and any state when the host is replaced`, async ({
    page,
  }) => {
    const sentence = botState === "no_host" ? NOT_READY : UNREAD;
    await boot(page, { botState, botAnswer: sentence });
    const panel = await openBot(page);
    const note = panel.getByTestId("bot-host-note");
    const reads = () => callsTo(page, "bot_state").then((calls) => calls.length);
    /** Does `what`, which reads the state once more. */
    const readsAgain = async (what: () => Promise<unknown>) => {
      const before = await reads();
      await what();
      await expect.poll(reads).toBe(before + 1);
    };
    await expect(note).toContainText(sentence);
    await box(panel).blur();
    await readsAgain(() => box(panel).focus());
    await expect(note).toContainText(sentence);
    await readsAgain(() => say(panel, "chào"));
    await expect(panel.getByRole("button", { name: "Thử lại" })).toBeVisible();
    // the sentence of the failed message stands once, not in the note too
    await expect(panel.getByRole("alert")).toHaveCount(1);
    await readsAgain(() => panel.getByRole("button", { name: "Thử lại" }).press("Enter"));
    // ready now: the next turn to the box finds it, and no later one asks again
    await setFake(page, { botState: "ok", botAnswer: { reply: "Chào bạn." } });
    await box(panel).blur();
    await readsAgain(() => box(panel).focus());
    await expect(note).toHaveCount(0);
    const settled = await reads();
    await box(panel).blur();
    await say(panel, "chào");
    await expect(panel.getByTestId("bot-turn-bot")).toContainText("Chào bạn.");
    expect(await reads()).toBe(settled);
    await setFake(page, { botState: "old" });
    await readsAgain(() => emit(page, "host-lost", { sessions: [] }));
    await expect(note).toContainText("Host này chưa có công cụ đọc cho bot.");
  });
}

test("Bot panel: each proposal the app took out is said with its fixed sentence, beside the card that stays", async ({ page }) => {
  await boot(page, { botAnswer: { reply: "Một việc.", actions: [{ type: "task", title: "Fix it", prompt: "Look", cwd: "/r/app" }], dropped: 2 } });
  const panel = await openBot(page);
  await say(panel, "làm gì?");
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await expect(panel.getByTestId("bot-turn-bot").getByText(DROPPED)).toHaveCount(2);
});

test("Bot panel: what is kept of an answer is its words, cards and what was read, and nothing the answer does not name", async ({ page }) => {
  const reads = [
    { tool: "overview", count: 14, keys: [] },
    { tool: "item.get", count: 6, keys: ["IKE-12"] },
  ];
  const seen = [{ kind: "item", id: "wi-0a1b2c3d4e5f" }];
  await boot(page, { botAnswer: { reply: "Đã xem.", reads, seen, files: true, unnamed: { title: "made-up-words-of-a-tool" } } });
  const panel = await openBot(page);
  await say(panel, "IKE-12 sao rồi?");
  await expect(panel.getByTestId("bot-turn-bot")).toContainText("Đã xem.");
  await expect.poll(() => stored(page)).toContain("Đã xem.");
  const kept = await stored(page);
  expect(JSON.parse(kept).turns[1]).toMatchObject({ from: "bot", text: "Đã xem.", reads, seen, files: true });
  expect(kept).not.toContain("made-up-words-of-a-tool");
});

test("Bot panel: a conversation kept without what was read still opens, with its card, and goes with the next message", async ({ page }) => {
  const turns = [
    { from: "user", text: "câu cũ" },
    { from: "bot", text: "trả lời cũ", actions: [{ type: "task", title: "Old card", prompt: "p", cwd: "/r/app" }] },
  ];
  await page.addInitScript(
    (v) => localStorage.getItem("iketerm.bot") ?? localStorage.setItem("iketerm.bot", v),
    JSON.stringify({ turns, done: {}, watch: [] }),
  );
  await boot(page, { botAnswer: { reply: "Ừ." } });
  const panel = await openBot(page);
  await expect(panel.getByTestId("bot-action").getByRole("button", { name: "Duyệt" })).toBeEnabled();
  await say(panel, "tiếp");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  expect((await callsTo(page, "bot_ask"))[0].args.conversation).toEqual([
    { from: "user", text: "câu cũ" },
    { from: "bot", text: expect.stringContaining("trả lời cũ") },
  ]);
});

test("Bot panel: in English, the notes and the repos of the panel are English", async ({ page }) => {
  await english(page);
  await boot(page, { botState: "old", botAnswer: { host: "old" }, recent: ["/r/app"] } as any);
  await page.keyboard.press("Meta+Shift+KeyK");
  const panel = page.getByTestId("bot-panel");
  await expect(panel.getByTestId("bot-provider-note")).toHaveText(t(PROVIDER));
  await expect(panel.getByTestId("bot-host-note")).toContainText(t(NO_TOOLS));
  await expect(panel.getByTestId("bot-host-note")).toContainText(t(NOT_FILTERED));
  await expect(panel.getByTestId("bot-repos")).toHaveText(t("Bot thấy: {repos}", { repos: "app" }));
  for (const id of ["bot-provider-note", "bot-host-note", "bot-repos"]) await expect(panel.getByTestId(id)).not.toContainText(/[À-ỹ]/);
  await expect(panel.getByLabel(t("Tin nhắn cho bot"))).toBeVisible();
});

test("Bot panel: a host that does not give its facts: the bot answers, the note says so, a proposed run is no card, no workflow list", async ({ page }) => {
  await page.clock.install();
  await boot(page, {
    botState: "old",
    botAnswer: {
      reply: "Chào bạn.",
      host: "old",
      actions: [
        { type: "task", title: "Fix it", prompt: "Look", cwd: "/r/app" },
        { type: "run", workflow: "wf-ship", task: "Ship it", cwd: "/r/app" },
      ],
    },
  });
  const panel = await openBot(page);
  const note = panel.getByTestId("bot-host-note");
  await expect(note).toContainText(NO_TOOLS);
  await expect(note).toContainText(NOT_FILTERED);
  const made = await since(page);
  await say(panel, "chào");
  await expect(panel.getByTestId("bot-turn-bot")).toContainText("Chào bạn.");
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await expect(panel.getByTestId("bot-action")).toContainText("Fix it");
  expect((await made()).filter((c) => LISTS.includes(c))).toEqual([]);
});

// The press rules of a card. A button that is off stays in place (`aria-disabled`), and an ordinary click of a test waits until it is on.

const DECLINED = "Đã bỏ qua đề xuất";
const UNKNOWN = "Không rõ kết quả";
/** What an unknown card says to do, by the command it was pressed for. */
const LOOK = { task_create: "Xem danh sách Task trước khi hỏi bot lại.", wfrun_start: "Xem danh sách lần chạy trước khi hỏi bot lại." };
const NOT_SENT = "Chưa gửi được: thẻ đã được bấm, hoặc không lưu được trạng thái của nó.";
const TASK = { type: "task", title: "Fix it", prompt: "Look", cwd: "/r/app" };
const RUN = { type: "run", workflow: "wf-ship", task: "Ship it", cwd: "/r/app" };
const SECOND = { ...TASK, title: "Second" };
const lines = (n: number) => Array.from({ length: n }, (_, i) => `dòng ${i + 1}`).join("\n");

const card = (panel: Locator, n = 0) => panel.getByTestId("bot-action").nth(n);
const yes = (c: Locator) => c.getByRole("button", { name: "Duyệt", exact: true });
const no = (c: Locator) => c.getByRole("button", { name: "Bỏ qua", exact: true });
const showAll = (c: Locator) => c.getByRole("button", { name: "Xem hết", exact: true });
const decisions = (c: Locator) => c.getByRole("button", { name: /^(Duyệt|Bỏ qua)$/ });
const run = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Duyệt và chạy" });
/** A real click where the button stands, on or off. */
const push = (button: Locator) => button.click({ force: true });
const count = async (page: Page, cmd: string) => (await callsTo(page, cmd)).length;
/** One frame of the browser's own, which the test's clock does not hold back. */
const frame = (page: Page) => page.evaluate(() => new Promise<void>((done) => (window as any).__frame(() => (window as any).__frame(() => done()))));

/** Opens the panel on a clock the test moves, asks, and waits for the cards. The clock is stopped from the message on. */
async function asked(page: Page, actions: object[], fake: Fake = {}) {
  await page.addInitScript(() => ((window as any).__frame = window.requestAnimationFrame.bind(window)));
  await page.clock.install();
  await boot(page, { botAnswer: { reply: "Đề xuất.", actions }, ...fake });
  const panel = await openBot(page);
  await expect(box(panel)).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await say(panel, "làm gì?");
  await expect(panel.getByTestId("bot-action")).toHaveCount(actions.length);
  return panel;
}

/** Waits out, on the stopped clock, the time a card's button is off; a scroll that brings it into view comes first. */
async function settle(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded();
  await frame(page);
  await expect
    .poll(async () => {
      await page.clock.runFor(1100);
      return button.getAttribute("aria-disabled");
    })
    .toBe("false");
}

/** A new load of the page over the same storage. */
async function reload(page: Page) {
  await page.clock.resume();
  await page.reload();
  await expect(page.getByTestId("bot-panel")).toBeVisible();
}

test("Bot panel: a card's buttons do nothing in its first second, by pointer or by key, and decide after it", async ({ page }) => {
  const c = card(await asked(page, [TASK]));
  for (const button of [yes(c), no(c)]) await expect(button).toHaveAttribute("aria-disabled", "true");
  await push(yes(c));
  await push(no(c));
  await yes(c).press("Enter");
  await page.clock.runFor(500);
  await push(yes(c));
  await expect(yes(c)).toHaveAttribute("aria-disabled", "true");
  await expect(c).not.toContainText(DECLINED);
  expect(await count(page, "task_create")).toBe(0);
  await settle(page, yes(c));
  await push(yes(c));
  await expect(c).toContainText("Đã tạo task");
  expect(await count(page, "task_create")).toBe(1);
});

test("Bot panel: a click made by a script decides nothing, on either button of either card", async ({ page }) => {
  const panel = await asked(page, [TASK, RUN]);
  await settle(page, yes(card(panel)));
  const reads = await count(page, "workflow_list");
  for (const n of [0, 1])
    for (const button of [no(card(panel, n)), yes(card(panel, n))]) {
      await button.evaluate((el: HTMLElement) => el.click());
      await button.dispatchEvent("click");
    }
  expect(await count(page, "task_create")).toBe(0);
  expect(await count(page, "workflow_list")).toBe(reads);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const n of [0, 1]) await expect(decisions(card(panel, n))).toHaveCount(2);
  // the same button under a person's pointer decides
  await push(yes(card(panel)));
  await expect(card(panel)).toContainText("Đã tạo task");
});

test("Bot panel: a new card takes no focus, words and Enter in the message box decide nothing, Enter and Space on a card's own button do", async ({ page }) => {
  await boot(page, { botAnswer: { reply: "Đề xuất.", actions: [TASK, SECOND] }, hostFault: { local: { bot_ask: { delayMs: 1500 } } } });
  const panel = await openBot(page);
  await say(panel, "làm gì?");
  await page.keyboard.type("đang gõ");
  await expect(panel.getByTestId("bot-action")).toHaveCount(2);
  await expect(yes(card(panel, 1))).toHaveAttribute("aria-disabled", "false");
  await expect(box(panel)).toBeFocused();
  await expect(box(panel)).toHaveValue("đang gõ");
  await setFake(page, { botAnswer: { reply: "Không có gì." }, hostFault: {} });
  for (const [turns, words] of ["duyệt", "yes"].entries()) {
    await say(panel, words);
    await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(turns + 2);
    await expect(box(panel)).toBeFocused();
  }
  await box(panel).press("Enter");
  expect(await count(page, "task_create")).toBe(0);
  for (const n of [0, 1]) await expect(decisions(card(panel, n))).toHaveCount(2);
  const by = async (button: Locator, key: string) => {
    await button.focus();
    await expect(button).toHaveAttribute("aria-disabled", "false");
    await page.keyboard.press(key);
  };
  await by(yes(card(panel)), "Enter");
  await expect(card(panel)).toContainText("Đã tạo task");
  await by(no(card(panel, 1)), "Space");
  await expect(card(panel, 1)).toContainText(DECLINED);
  expect(await count(page, "task_create")).toBe(1);
});

test("Bot panel: in a short chat, an earlier card that grows through Xem hết starts the second again for the card below it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  const panel = await asked(page, [{ ...TASK, prompt: lines(30) }, SECOND]);
  const [first, second] = [card(panel), card(panel, 1)];
  await settle(page, yes(second));
  const log = panel.getByRole("log");
  const noScroll = () => log.evaluate((el) => el.scrollHeight <= el.clientHeight);
  expect(await noScroll()).toBe(true);
  const top = (await second.boundingBox())!.y;
  await push(showAll(first));
  await expect.poll(async () => (await second.boundingBox())!.y).toBeGreaterThan(top);
  expect(await noScroll(), "the chat still does not scroll").toBe(true);
  await expect(yes(second)).toHaveAttribute("aria-disabled", "true");
  await push(yes(second));
  expect(await count(page, "task_create")).toBe(0);
  await settle(page, yes(second));
  await push(yes(second));
  await expect(second).toContainText("Đã tạo task");
});

test("Bot panel: a scroll of the chat and a new turn each start a card's second again", async ({ page }) => {
  const panel = await asked(page, [TASK], { botAnswer: { reply: lines(60), actions: [TASK] } });
  const c = card(panel);
  await settle(page, yes(c));
  await panel.getByRole("log").evaluate((el) => (el.scrollTop -= 40));
  await expect(yes(c)).toHaveAttribute("aria-disabled", "true");
  await push(yes(c));
  await settle(page, yes(c));
  await setFake(page, { botAnswer: { reply: "Thêm." } });
  await say(panel, "còn gì?");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  await expect(yes(c)).toHaveAttribute("aria-disabled", "true");
  await push(yes(c));
  expect(await count(page, "task_create")).toBe(0);
});

for (const [on, name] of [
  ["pointer", "a turn that arrives while the pointer is on a card does not move the card"],
  ["focus", "a turn that arrives while the focus is on a card does not move the card"],
  ["neither", "a turn that arrives with pointer and focus off the cards is scrolled into view"],
] as const) {
  test(`Bot panel: ${name}`, async ({ page }) => {
    await boot(page, { botAnswer: { reply: "Đề xuất.", actions: [TASK] } });
    const panel = await openBot(page);
    await say(panel, "làm gì?");
    const c = card(panel);
    await expect(c).toBeVisible();
    await setFake(page, { botAnswer: { reply: lines(60) }, hostFault: { local: { bot_ask: { delayMs: 2000 } } } });
    await say(panel, "còn gì?");
    await expect(panel.getByRole("status", { name: "Bot đang trả lời" })).toBeVisible();
    if (on === "focus") await yes(c).focus();
    if (on === "pointer") await c.hover();
    else await page.mouse.move(0, 0);
    const top = (await c.boundingBox())!.y;
    await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
    if (on === "neither") await expect.poll(async () => (await c.boundingBox())!.y).toBeLessThan(top - 100);
    else expect((await c.boundingBox())!.y).toBeCloseTo(top, 0);
  });
}

test("Bot panel: a 100 KiB prompt says its size and cannot be approved until Xem hết has shown all of it", async ({ page }) => {
  const prompt = `${"a".repeat(63)}\n`.repeat(1599) + "b".repeat(64);
  const c = card(await asked(page, [{ ...TASK, prompt }]));
  await expect(c).toContainText("Nội dung: 100.0 KiB");
  await settle(page, no(c));
  await expect(yes(c)).toHaveAttribute("aria-disabled", "true");
  await push(yes(c));
  expect(await count(page, "task_create")).toBe(0);
  await push(showAll(c));
  await expect(showAll(c)).toHaveCount(0);
  const text = c.locator("pre");
  expect(await text.textContent()).toBe(prompt);
  expect(await text.evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])).toEqual([0, 0]);
  await settle(page, yes(c));
  await push(yes(c));
  await expect.poll(() => count(page, "task_create")).toBe(1);
  expect((await callsTo(page, "task_create"))[0].args.prompt).toBe(prompt);
});

test("Bot panel: a short text needs no Xem hết; one unbroken line and a long run task do, and the run dialog opens only after", async ({ page }) => {
  const panel = await asked(page, [TASK, { ...TASK, prompt: "x".repeat(8000) }, { ...RUN, task: lines(40) }]);
  await expect(card(panel)).toContainText("Nội dung: 4 B");
  await expect(showAll(card(panel))).toHaveCount(0);
  await settle(page, yes(card(panel)));
  const reads = await count(page, "workflow_list");
  for (const n of [1, 2]) {
    await expect(showAll(card(panel, n))).toBeVisible();
    await expect(yes(card(panel, n))).toHaveAttribute("aria-disabled", "true");
    await push(yes(card(panel, n)));
  }
  expect(await count(page, "task_create")).toBe(0);
  expect(await count(page, "workflow_list")).toBe(reads);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await push(showAll(card(panel, 1)));
  const line = card(panel, 1).locator("pre");
  expect(await line.evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])).toEqual([0, 0]);
  await push(showAll(card(panel, 2)));
  await settle(page, yes(card(panel, 2)));
  await push(yes(card(panel, 2)));
  await expect(run(page)).toBeVisible();
});

test("Bot panel: two quick clicks on Duyệt give one task_create, and while it is out the card takes no other press", async ({ page }) => {
  const c = card(await asked(page, [TASK], { hostFault: { local: { task_create: { never: true } } } }));
  await settle(page, yes(c));
  await yes(c).dblclick({ force: true });
  await push(yes(c));
  await push(no(c));
  await page.clock.runFor(60_000);
  await push(yes(c));
  expect(await count(page, "task_create")).toBe(1);
  for (const button of [yes(c), no(c)]) await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(c).not.toContainText(DECLINED);
});

test("Bot panel: two quick clicks on a run card open one dialog, and two on its button give one wfrun_start", async ({ page }) => {
  const c = card(await asked(page, [RUN], { hostFault: { local: { wfrun_start: { never: true } } } }));
  await settle(page, yes(c));
  const reads = await count(page, "workflow_list");
  await yes(c).dblclick({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(await count(page, "workflow_list")).toBe(reads + 1);
  await run(page).dblclick();
  await page.clock.runFor(1000);
  expect(await count(page, "wfrun_start")).toBe(1);
});

test("Bot panel: a press is on disk before anything is sent, and its result is kept with the card", async ({ page }) => {
  const panel = await asked(page, [TASK, RUN]);
  await page.evaluate(() => {
    const tauri = (window as any).__TAURI_INTERNALS__;
    const invoke = tauri.invoke;
    (window as any).__atSend = {};
    tauri.invoke = (cmd: string, ...rest: unknown[]) => {
      if (cmd === "task_create" || cmd === "wfrun_start") (window as any).__atSend[cmd] = localStorage.getItem("iketerm.bot");
      return invoke(cmd, ...rest);
    };
  });
  await settle(page, yes(card(panel)));
  await push(yes(card(panel)));
  await expect(card(panel)).toContainText("Đã tạo task");
  await settle(page, yes(card(panel, 1)));
  await push(yes(card(panel, 1)));
  await run(page).click();
  await expect(card(panel, 1)).toContainText("Đã chạy wr-new");
  const atSend = await page.evaluate(() => (window as any).__atSend);
  expect(JSON.parse(atSend.task_create).pressing).toEqual(["1:0"]);
  expect(JSON.parse(atSend.wfrun_start).pressing).toEqual(["1:1"]);
  const kept = JSON.parse(await stored(page));
  expect([Object.keys(kept.done).sort(), kept.pressing]).toEqual([["1:0", "1:1"], []]);
});

test("Bot panel: when the press cannot be saved, nothing is sent and the panel says so", async ({ page }) => {
  const panel = await asked(page, [TASK, RUN]);
  await settle(page, yes(card(panel)));
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "iketerm.bot") throw new DOMException("full", "QuotaExceededError");
      set.call(this, key, value);
    };
  });
  await push(yes(card(panel)));
  await expect(panel.getByRole("alert")).toContainText(NOT_SENT);
  expect(await count(page, "task_create")).toBe(0);
  await settle(page, yes(card(panel, 1)));
  await push(yes(card(panel, 1)));
  await run(page).click();
  await expect(page.getByRole("dialog")).toContainText(NOT_SENT);
  expect(await count(page, "wfrun_start")).toBe(0);
});

for (const [action, cmd] of [
  [TASK, "task_create"],
  [RUN, "wfrun_start"],
] as const) {
  /** Presses the card to the point where `cmd` is sent. */
  const send = async (page: Page, c: Locator) => {
    await settle(page, yes(c));
    await push(yes(c));
    if (cmd === "wfrun_start") await run(page).click();
    await expect.poll(() => count(page, cmd)).toBe(1);
  };

  test(`Bot panel: a reload while ${cmd} is out leaves the card as unknown, with no button, also after another reload`, async ({ page }) => {
    const panel = await asked(page, [action], { hostFault: { local: { [cmd]: { never: true } } } });
    const c = card(panel);
    await send(page, c);
    await expect(c).not.toContainText(UNKNOWN);
    await expect(c).not.toContainText(LOOK[cmd]);
    for (let load = 0; load < 2; load++) {
      await reload(page);
      await expect(c).toContainText(UNKNOWN);
      await expect(c).toContainText(LOOK[cmd]);
      await expect(decisions(c)).toHaveCount(0);
      expect(await count(page, cmd)).toBe(0);
    }
    await say(panel, "sao rồi?");
    await expect.poll(() => count(page, "bot_ask")).toBe(1);
    expect((await callsTo(page, "bot_ask"))[0].args.conversation[1].text).not.toContain("waiting for the user");
  });
}

test("Bot panel: Bỏ qua sends nothing and still reads so after a reload", async ({ page }) => {
  const panel = await asked(page, [TASK, RUN]);
  for (const n of [0, 1]) {
    await settle(page, no(card(panel, n)));
    await push(no(card(panel, n)));
    await expect(card(panel, n)).toContainText(DECLINED);
    await expect(decisions(card(panel, n))).toHaveCount(0);
  }
  for (const cmd of ["task_create", "wfrun_start"]) expect(await count(page, cmd)).toBe(0);
  await reload(page);
  for (const n of [0, 1]) {
    await expect(card(panel, n)).toContainText(DECLINED);
    await expect(decisions(card(panel, n))).toHaveCount(0);
  }
  await say(panel, "sao rồi?");
  await expect.poll(() => count(page, "bot_ask")).toBe(1);
  expect((await callsTo(page, "bot_ask"))[0].args.conversation[1].text).not.toContain("waiting for the user");
});

test("Bot panel: the turn the app adds when a watched task ends carries no card", async ({ page }) => {
  const panel = await asked(page, [TASK]);
  await settle(page, yes(card(panel)));
  await push(yes(card(panel)));
  await expect(card(panel)).toContainText("Đã tạo task tk-000000000001");
  await setFake(page, { hostTasks: [{ id: "tk-000000000001", title: "Fix it", observed: "succeeded" }] } as any);
  await page.clock.runFor(5100);
  const turns = panel.getByTestId("bot-turn-bot");
  await expect(turns).toHaveCount(2);
  await expect(turns.nth(1)).toContainText("xong");
  await expect(turns.nth(1).getByTestId("bot-action")).toHaveCount(0);
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  expect(await count(page, "bot_ask")).toBe(1);
});

test("Bot panel: a new conversation while a watched task is read: nothing of the earlier one is told or kept", async ({ page }) => {
  const panel = await asked(page, [TASK]);
  await settle(page, yes(card(panel)));
  await push(yes(card(panel)));
  await expect(card(panel)).toContainText("Đã tạo task tk-000000000001");
  await setFake(page, {
    hostTasks: [{ id: "tk-000000000001", title: "Fix it", observed: "succeeded" }],
    hostFault: { local: { task_list: { delayMs: 3000 } } },
  } as any);
  const reads = await count(page, "task_list");
  await page.clock.runFor(5100);
  await expect.poll(() => count(page, "task_list")).toBe(reads + 1);
  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await setFake(page, { hostFault: {} });
  await say(panel, "lại đi");
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await page.clock.runFor(4000);
  await settle(page, yes(card(panel)));
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(1);
  await expect(decisions(card(panel))).toHaveCount(2);
  expect(JSON.parse(await stored(page)).done).toEqual({});
});

test("Bot panel: hidden and control characters in a card's texts are shown as their codes, never as they are", async ({ page }) => {
  const mixed = (w: string) => `${w}\u202e\u200b\u200d\u200c\ufe0f\u0007${w}`;
  const codes = (w: string) => `${w}⟨U+202E⟩⟨U+200B⟩⟨U+200D⟩⟨U+200C⟩⟨U+FE0F⟩⟨U+0007⟩${w}`;
  const panel = await asked(
    page,
    [
      { ...TASK, title: mixed("t"), prompt: mixed("p") },
      { ...RUN, task: mixed("v"), ticket: mixed("K") },
    ],
    { wfWorkflows: [{ ...SHIP, name: mixed("n") }] },
  );
  for (const [n, words] of [
    [0, ["t", "p"]],
    [1, ["v", "K", "n"]],
  ] as const) {
    const shown = (await card(panel, n).textContent())!;
    expect([...shown].filter((c) => "\u0007\u200b\u200c\u200d\u202e\ufe0f".includes(c))).toEqual([]);
    for (const w of words) expect(shown).toContain(codes(w));
  }
});

test("Bot panel: the focus goes to the text or the card when Xem hết, Duyệt, Bỏ qua or the run dialog is gone", async ({ page }) => {
  const panel = await asked(page, [{ ...TASK, prompt: lines(40) }, SECOND, RUN]);
  const [first, second, third] = [card(panel), card(panel, 1), card(panel, 2)];
  await settle(page, no(first));
  await expect(yes(first)).toHaveAccessibleDescription("Nội dung: 350 B · Xem hết rồi mới duyệt được");
  await showAll(first).press("Enter");
  await expect(first.locator("pre")).toBeFocused();
  await expect(yes(first)).toHaveAccessibleDescription("");
  await settle(page, yes(first));
  await yes(first).press("Enter");
  await expect(first).toContainText("Đã tạo task");
  await expect(first).toBeFocused();
  await settle(page, no(second));
  await no(second).press("Space");
  await expect(second).toContainText(DECLINED);
  await expect(second).toBeFocused();
  // the run dialog, dismissed and then used
  await settle(page, yes(third));
  await yes(third).press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(third).toBeFocused();
  await settle(page, yes(third));
  await yes(third).press("Enter");
  await run(page).press("Enter");
  await expect(third).toContainText("Đã chạy");
  await expect(third).toBeFocused();
});

test("Bot panel: a new conversation while a run card reads the workflows: the late answer opens no dialog and marks no card", async ({ page }) => {
  const panel = await asked(page, [RUN]);
  await settle(page, yes(card(panel)));
  await setFake(page, { hostFault: { local: { workflow_list: { delayMs: 3000 } } } });
  const reads = await count(page, "workflow_list");
  await push(yes(card(panel)));
  await expect.poll(() => count(page, "workflow_list")).toBe(reads + 1);
  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await setFake(page, { hostFault: {} });
  await say(panel, "lại đi");
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await page.clock.runFor(4000);
  await settle(page, yes(card(panel)));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(decisions(card(panel))).toHaveCount(2);
  expect(await count(page, "wfrun_start")).toBe(0);
});

/** What a second copy of the app writes, over the same storage, as it sends the card `key`. */
const otherCopySends = (page: Page, key: string) =>
  page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem("iketerm.bot")!);
    localStorage.setItem("iketerm.bot", JSON.stringify({ ...s, pressing: [...s.pressing, k] }));
  }, key);

test("Bot panel: a card that a second copy of the app has sent is not sent again", async ({ page }) => {
  const panel = await asked(page, [TASK]);
  await settle(page, yes(card(panel)));
  await otherCopySends(page, "1:0");
  await push(yes(card(panel)));
  await expect(panel.getByRole("alert")).toContainText(NOT_SENT);
  await expect(card(panel)).toContainText(UNKNOWN);
  expect(await count(page, "task_create")).toBe(0);
  expect(JSON.parse(await stored(page)).pressing).toEqual(["1:0"]);
});

test("Bot panel: a press keeps on disk what a second copy of the app holds as sent", async ({ page }) => {
  const panel = await asked(page, [TASK, SECOND]);
  await settle(page, yes(card(panel)));
  await otherCopySends(page, "1:1");
  await push(yes(card(panel)));
  await expect(card(panel)).toContainText("Đã tạo task");
  await expect(card(panel, 1)).toContainText(UNKNOWN);
  expect(JSON.parse(await stored(page)).pressing).toEqual(["1:1"]);
  expect(await count(page, "task_create")).toBe(1);
});

test("Bot panel: source scan: approve is called from one onClick, and the bot's page files send these commands only", () => {
  const files = ["components/BotChat.tsx", "lib/useBot.ts", "lib/bot.ts", "lib/botPress.ts"].map((f) => readFileSync(`src/${f}`, "utf8"));
  const all = files.join("\n");
  const named = [...all.matchAll(/\binvoke(?:<[^()]*?>)?\(\s*"(\w+)"/g)].map((m) => m[1]);
  // every call names its command in place
  expect(named).toHaveLength(all.match(/\binvoke(?=[<(])/g)!.length);
  expect([...new Set(named)].sort()).toEqual([
    "bot_ask",
    "bot_state",
    "cancel_claude",
    "host_agent_def_list",
    "host_department_list",
    "host_item_detail",
    "host_item_edit",
    "host_place_list",
    "host_team_list",
    "host_workflow_use_list",
    "role_list",
    "task_create",
    "task_list",
    "wfrun_list",
    "wfrun_start",
    "workflow_list",
  ]);
  const panel = files[0];
  // the declaration and one call
  expect(panel.match(/\bapprove\(/g)).toHaveLength(2);
  expect(panel.match(/onApprove=\{\(\) => void approve\(/g)).toHaveLength(1);
  expect(panel.match(/\bonApprove\(\)/g)).toHaveLength(1);
  expect(panel.match(/onClick=\{[^\n]*\bonApprove\(\)/g)).toHaveLength(1);
  // the function that sends an assign is declared once and called once, and its command is named once
  expect(panel.match(/\bgive\(/g)).toHaveLength(2);
  expect(panel.match(/return give\(/g)).toHaveLength(1);
  expect(all.match(/"host_item_edit"/g)).toHaveLength(1);
});

test("Bot panel: in English, the words of a dismissed, an unknown and a long card are English", async ({ page }) => {
  const actions = [TASK, RUN, TASK, { ...TASK, prompt: lines(40) }];
  const turns = [
    { from: "user", text: "q" },
    { from: "bot", text: "a", actions },
  ];
  const kept = { turns, done: {}, watch: [], declined: ["1:0"], pressing: ["1:1", "1:2"] };
  await english(page);
  await page.addInitScript((v) => localStorage.setItem("iketerm.bot", v), JSON.stringify(kept));
  await boot(page);
  await page.keyboard.press("Meta+Shift+KeyK");
  const panel = page.getByTestId("bot-panel");
  await expect(card(panel)).toContainText("Dismissed");
  for (const [n, cmd] of [
    [1, "wfrun_start"],
    [2, "task_create"],
  ] as const) {
    await expect(card(panel, n)).toContainText("Result unknown");
    await expect(card(panel, n)).toContainText(t(LOOK[cmd]));
    await expect(card(panel, n)).not.toContainText(/[À-ỹ]/);
  }
  await expect(card(panel, 3).getByRole("button", { name: "Show all" })).toBeVisible();
  await expect(card(panel, 3)).toContainText("Text: ");
});

// A send that fails after the press: the host may or may not have done it.
for (const [action, cmd] of [
  [TASK, "task_create"],
  [RUN, "wfrun_start"],
] as const) {
  test(`Bot panel: ${cmd} that fails after the press leaves the card as unknown, with no button, also after a reload`, async ({ page }) => {
    const error = "mất kết nối tới host";
    const panel = await asked(page, [action, SECOND], { hostFault: { local: { [cmd]: { error } } } });
    const c = card(panel);
    await settle(page, yes(c));
    await push(yes(c));
    if (cmd === "wfrun_start") await run(page).click();
    await expect(c).toContainText(UNKNOWN);
    await expect(c).toContainText(LOOK[cmd]);
    await expect(decisions(c)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(panel.getByRole("alert")).toContainText(error);
    expect(await count(page, cmd)).toBe(1);
    // the other card is not held by the failed one
    await settle(page, no(card(panel, 1)));
    await reload(page);
    await expect(c).toContainText(UNKNOWN);
    await expect(decisions(c)).toHaveCount(0);
    expect(await count(page, cmd)).toBe(0);
  });
}

test("Bot panel: a card dismissed here that a second copy of the app has sent reads as unknown", async ({ page }) => {
  const panel = await asked(page, [TASK]);
  await settle(page, no(card(panel)));
  await otherCopySends(page, "1:0");
  await push(no(card(panel)));
  await expect(card(panel)).toContainText(UNKNOWN);
  await expect(card(panel)).not.toContainText(DECLINED);
});

test("Bot panel: a save for anything else keeps the marks a second copy of the app wrote", async ({ page }) => {
  const panel = await asked(page, [TASK, SECOND, TASK]);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("iketerm.bot")!);
    localStorage.setItem(
      "iketerm.bot",
      JSON.stringify({
        ...s,
        done: { "1:0": "Đã tạo task tk-kia" },
        watch: [{ key: "1:0", kind: "task", id: "tk-kia", what: "x" }],
        declined: ["1:1"],
        pressing: ["1:2"],
      }),
    );
  });
  // a message is an ordinary save: it does not press a card
  // a later time than the first message's, on the stopped clock
  await page.clock.runFor(1000);
  await say(panel, "tiếp");
  await expect(card(panel)).toContainText("Đã tạo task tk-kia");
  await expect(card(panel, 1)).toContainText(DECLINED);
  await expect(card(panel, 2)).toContainText(UNKNOWN);
  // the answer to it has the same words and its own cards: no mark of the earlier ones is theirs
  for (const n of [3, 4, 5]) await expect(no(card(panel, n))).toBeVisible();
  await expect
    .poll(async () => JSON.parse(await stored(page)))
    .toMatchObject({ done: { "1:0": "Đã tạo task tk-kia" }, watch: [{ id: "tk-kia" }], declined: ["1:1"], pressing: ["1:2"] });
  expect(await count(page, "task_create")).toBe(0);

  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await expect.poll(async () => JSON.parse(await stored(page))).toMatchObject({ turns: [], done: {}, watch: [], declined: [], pressing: [] });
});

/** What the page returns beside a reply for what was read. */
const READS = [{ tool: "overview", count: 14, keys: ["APP-7"] }];

test("Bot panel: the line under an answer says what was read, from the app's words and not the reply's", async ({ page }) => {
  await boot(page, { botAnswer: { reply: "zz-canary-zz đã đọc Việc APP-99.", reads: READS, seen: [], files: true } } as any);
  const panel = await openBot(page);
  await say(panel, "chào");
  await expect(panel.getByTestId("bot-reads")).toHaveText("Bot đã đọc: tổng quan · có thể đã đọc tệp trong repo");

  await setFake(page, { botAnswer: { reply: "Không đọc gì.", reads: [], seen: [], files: false } } as any);
  await say(panel, "nữa");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  await expect(panel.getByTestId("bot-reads")).toHaveCount(1);

  await setFake(page, { botAnswer: { reply: "Chỉ tệp.", reads: [], seen: [], files: true } } as any);
  await say(panel, "nữa");
  await expect(panel.getByTestId("bot-reads").nth(1)).toHaveText("Bot có thể đã đọc tệp trong repo");

  const lists = ["workflow.list", "workflow.list", "assignee.options", "audit.list", "check.results", "queue.get"];
  const counts = [2, 2, 3, 1, 4, 0];
  await setFake(page, { botAnswer: { reply: "Đã xem.", reads: lists.map((tool, i) => ({ tool, count: counts[i], keys: [] })), seen: [] } } as any);
  await say(panel, "nữa");
  await expect(panel.getByTestId("bot-reads").nth(2)).toHaveText(
    "Bot đã đọc: 2 quy trình, 3 người nhận, 1 quyết định, kết quả kiểm tra (4 kiểm tra), hàng chờ chỗ chạy (0 mục đang chờ hoặc không chạy)",
  );
});

test("Bot panel: in English, the line of what was read is English", async ({ page }) => {
  const turns = [
    { from: "user", text: "q" },
    { from: "bot", text: "a", reads: [...READS, { tool: "item.get", count: 3, keys: ["APP-12"] }, { tool: "run.list", count: 1, keys: [] }], files: true },
  ];
  await english(page);
  await page.addInitScript((v) => localStorage.setItem("iketerm.bot", v), JSON.stringify({ turns }));
  await boot(page);
  await page.keyboard.press("Meta+Shift+KeyK");
  await expect(page.getByTestId("bot-reads")).toHaveText("The bot read: overview, Task APP-12, 1 workflow run · may have read files in the repo");
});

test("Bot panel: the timeline says which tool the bot read, how it went and how many", async ({ page }) => {
  const line = (seq: number, data: object) => ({ seq, day: "2026-12-07", ts: "2026-12-07T01:00:00Z", session: null, type: "agent.tool_read", data });
  await boot(page, {
    timeline: [
      line(2, { tool: "overview", id: null, outcome: "ok", count: 46, bytes: 900, turn: "bot-1" }),
      line(1, { tool: "unknown", id: null, outcome: "invalid", count: 0, bytes: 70, turn: "bot-1" }),
    ],
  } as any);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
  await page.getByRole("group", { name: "Cách xem", exact: true }).getByRole("button", { name: "Dòng thời gian", exact: true }).click();
  const rows = page.getByTestId("timeline-event");
  await expect(rows.nth(0)).toContainText("Bot đọc tổng quan · được · 46 mục");
  await expect(rows.nth(1)).toContainText("Bot đọc công cụ khác · yêu cầu không hợp lệ");
  await expect(rows.nth(1)).not.toContainText("0 mục");
});

// The card that assigns a Việc (docs/v6-bot-tools-spec.md, section 6). The bot names ids and a reason; every other word of
// the card is the page's, from its own read of the host. `assignee` and the "from" side of a card come in three shapes: nobody, a typed name, a target.
const NOT_READ = "Bot nhắc tới một mục mà nó chưa đọc";
const NOT_ALLOWED = "Bot đề xuất việc mà bot không được đề xuất";
const REASON = "Lý do của bot, chỉ để tham khảo";
const ASSIGNED = "Đã giao VIEC-A";
const STALE = "Đã cũ";
const STALE_ASK = "Đã cũ. Hỏi bot lại.";
const WAITS = "Lượt giao đang chờ chỗ chạy của Việc này sẽ bị bỏ.";
const QUEUE_UNREAD = "Không đọc được hàng chờ chỗ chạy. Lượt giao nào của Việc này đang chờ sẽ bị bỏ.";
const LOOK_ITEM = "Mở Việc để xem trước khi hỏi bot lại.";
const DROPPED_LINE = "Bỏ một đề xuất: ";
const REFUSED = "Không giao được: ";

const TO = { kind: "agent", id: AG.avail };
const toAgent = (id: string) => `Agent ${ownName(id)} (${id})`;
const SEEN = [
  { kind: "item", id: "wi-a" },
  { kind: "item", id: "wi-w" },
  { kind: "item", id: "wi-c" },
  { kind: "agent", id: AG.avail },
  { kind: "agent", id: AG.avail2 },
  { kind: "agent", id: AG.paused },
  { kind: "team", id: ID.team },
  { kind: "workflow_use", id: ID.use },
];
const assign = (over: object = {}) => ({ type: "assign", item: "wi-a", to: TO, reason: "Đang rảnh.", ...over });
const CORE = team({ name: "Nhóm lõi" });

const line = (waiting: object[] = []) => ({ limit: 2, going: 0, waiting, removed: [] });
const waiting = (task: string) => ({ request: "pr-1", task, askedAt: "2026-12-30T09:00:00Z" });
const itemA = (over: object = {}) => viecCard("wi-a", "todo", { repo: PATH.app, repoId: REPO.app, ...over });
const itemW = (over: object = {}) => viecCard("wi-w", "todo", { repo: PATH.web, repoId: REPO.web, ...over });
/** The host behind a card: agents, Đội, uses, two Việc and a limit of runs with nothing waiting. */
const desk = (a: object = {}, over: Record<string, unknown> = {}) => ({
  ...world({ teams: [CORE] }),
  viec: { cards: [itemA(a), itemW()] },
  places: { local: line() },
  ...over,
});
/** A Việc with one Lượt giao, `tk-1`, as its detail says. */
const detail = () => ({
  "wi-a": {
    card: itemA(),
    tasks: [{ id: "tk-1", title: "t", desired: "active", state: "queued", createdAt: "2026-12-30T09:00:00Z", updatedAt: "2026-12-30T09:00:00Z" }],
    runs: [],
    plans: [],
    gates: [],
    wfruns: [],
    prs: [],
    diffTask: null,
    cut: [],
  },
});

const offer = (page: Page, actions: object[], fake: object = desk()) =>
  asked(page, actions, { ...fake, botAnswer: { reply: "Đề xuất.", actions, seen: SEEN } } as any);
const approve = async (page: Page, c: Locator) => {
  await settle(page, yes(c));
  await push(yes(c));
};
const openIt = (c: Locator) => c.getByRole("button", { name: "Mở Việc", exact: true });
/** A card that is over: no decision, no undo, and the one button that opens the Việc. */
async function over(c: Locator, words: string) {
  await expect(c).toContainText(words);
  await expect(openIt(c)).toBeVisible();
  await expect(c.getByRole("button")).toHaveCount(1);
}
const edits = (page: Page) => callsTo(page, "host_item_edit");
const change = (c: Locator) => c.getByTestId("bot-assign-change");
const waitsLine = (c: Locator) => c.getByTestId("bot-assign-waits");
const reasonBox = (c: Locator) => c.getByTestId("bot-assign-reason");
const changeItem = (page: Page, patch: object) => page.evaluate((p) => Object.assign((window as any).__fake.state.viec.cards[0].item, p), patch);
const storedItem = (page: Page) => page.evaluate(() => (window as any).__fake.state.viec.cards[0].item);

for (const [shape, item, from, shown] of [
  ["nobody", {}, "không có người nhận", { assignee: null, assigneeKind: null, assigneeId: null }],
  ["a typed name without an id", { assignee: "Lan" }, "Người Lan", { assignee: "Lan", assigneeKind: null, assigneeId: null }],
  [
    "a target",
    { assignee: "Nhóm lõi", assigneeTarget: { kind: "team", id: ID.team } },
    `Đội Nhóm lõi (${ID.team})`,
    { assignee: "Nhóm lõi", assigneeKind: "team", assigneeId: ID.team },
  ],
] as const) {
  test(`Bot assign card: from ${shape}: the page's own line, and only ids and what it showed reach the host`, async ({ page }) => {
    const c = card(await offer(page, [assign()], desk(item)));
    for (const words of ["VIEC-A", "Title a", PATH.app, STATUS_WORD.todo]) await expect(c).toContainText(words);
    await expect(change(c)).toHaveText(`Từ ${from} sang ${toAgent(AG.avail)}`);
    await expect(reasonBox(c)).toHaveText(`${REASON}Đang rảnh.`);
    await expect(c).not.toContainText(/null|undefined|\(\)/);
    await expect(waitsLine(c)).toHaveCount(0);
    await expect(decisions(c)).toHaveCount(2);
    const before = await page.evaluate(() => (window as any).__fake.calls.length as number);
    await approve(page, c);
    await over(c, ASSIGNED);
    const shownCard = { shown: { status: "todo", rev: 1, title: "Title a", repo: PATH.app, ...shown } };
    expect((await edits(page)).map((call) => call.args)).toEqual([{ args: { id: "wi-a", assigneeTarget: TO, card: shownCard } }]);
    // it assigns, and starts, moves or decides nothing
    const sent = await page.evaluate((n) => (window as any).__fake.calls.slice(n).map((call: any) => call.cmd as string), before);
    expect(sent.filter((cmd: string) => /_(create|start|move|close|edit|cancel|decide|link|block|propose)$/.test(cmd))).toEqual(["host_item_edit"]);
    expect((await storedItem(page)).assigneeTarget).toEqual(TO);
  });
}

test("Bot assign card: a person, an agent and a Đội of one name are told apart, and a use of a workflow says its kind and id", async ({ page }) => {
  const held = { assignee: "Trang", assigneeTarget: TO };
  const fake = desk(
    {},
    {
      hostRoles: HOST_ROLES.map((r) => (r.id === AG.avail ? { ...r, name: "Trang" } : r)),
      teams: [team({ name: "Trang" })],
      uses: [ikeUse()],
      viec: { cards: [itemA({ assignee: "Trang" }), itemW(held), viecCard("wi-c", "todo")] },
    },
  );
  const panel = await offer(
    page,
    [assign(), assign({ item: "wi-w", to: { kind: "team", id: ID.team } }), assign({ item: "wi-c", to: { kind: "use", id: ID.use } })],
    fake,
  );
  await expect(change(card(panel))).toHaveText(`Từ Người Trang sang Agent Trang (${AG.avail})`);
  await expect(change(card(panel, 1))).toHaveText(`Từ Agent Trang (${AG.avail}) sang Đội Trang (${ID.team})`);
  await expect(change(card(panel, 2))).toHaveText(`Từ không có người nhận sang Cách dùng quy trình Giao tính năng · Kỹ thuật · Trang (${ID.use})`);
});

test("Bot assign card: the reason and the title are plain text apart from the page's line, and the card names what the host holds", async ({ page }) => {
  const reason = '<b>gấp</b> [xem](http://x.example/a) <a href="http://x.example/a">đây</a>';
  await boot(page, {
    ...desk({ title: "<i>T</i>" }),
    // the reply names another Việc than the card
    botAnswer: { reply: "Mình đề xuất giao VIEC-W.", actions: [assign({ reason: `${reason}\u202e\u0007` })], seen: SEEN },
  } as any);
  const panel = await openBot(page);
  await say(panel, "giao giúp");
  const c = card(panel);
  await expect(c).toContainText("<i>T</i>");
  await expect(reasonBox(c)).toHaveText(`${REASON}${reason}⟨U+202E⟩⟨U+0007⟩`);
  await expect(c).toContainText("VIEC-A");
  await expect(c).not.toContainText("VIEC-W");
  await expect(c.locator("a, b, i, img")).toHaveCount(0);
  const words = (await c.textContent())!;
  expect([...words].filter((ch) => "\u0007\u202e".includes(ch))).toEqual([]);
  expect(words.indexOf("sang ")).toBeGreaterThan(-1);
  expect(words.indexOf(REASON)).toBeGreaterThan(words.indexOf("sang "));
  expect(words.indexOf(reason)).toBeGreaterThan(words.indexOf(REASON));
});

// A proposal that is no card. A good card for another Việc comes in the same answer: once it shows, the whole answer was judged.
const GOOD = assign({ item: "wi-w", to: { kind: "team", id: ID.team } });
const without = (id: string) => SEEN.filter((s) => s.id !== id);
for (const [why, bad, fake, seen, words] of [
  ["a Việc the bot did not read", assign(), desk(), without("wi-a"), NOT_READ],
  ["a target the bot did not read", assign(), desk(), without(AG.avail), NOT_READ],
  [
    "an agent that is paused",
    assign({ to: { kind: "agent", id: AG.paused } }),
    desk(),
    SEEN,
    `${ownName(AG.paused)} không chọn được: Đang tạm dừng · chưa Sẵn sàng`,
  ],
  ["the target the Việc already has", assign(), desk({ assignee: ownName(AG.avail), assigneeTarget: TO }), SEEN, `VIEC-A đã giao cho ${ownName(AG.avail)} rồi`],
  [
    "a current assignee whose pair cannot be read",
    assign(),
    desk({ assigneeTarget: { unreadable: true } }),
    SEEN,
    "không đọc được người nhận hiện tại của VIEC-A",
  ],
  [
    "a target that is gone from the host",
    assign({ to: { kind: "team", id: ID.team2 } }),
    desk(),
    [...SEEN, { kind: "team", id: ID.team2 }],
    "người nhận không còn trên host",
  ],
  [
    "a list of agents that cannot be read",
    assign(),
    desk({}, { agentDefsError: { code: "internal", message: "boom" } }),
    SEEN,
    "không đọc được Việc hoặc người nhận: boom",
  ],
] as const) {
  test(`Bot assign card: ${why} makes no card, and the line says why`, async ({ page }) => {
    await boot(page, { ...fake, botAnswer: { reply: "Đề xuất.", actions: [bad, GOOD], seen } } as any);
    const panel = await openBot(page);
    await say(panel, "giao giúp");
    await expect(card(panel)).toContainText("VIEC-W");
    await expect(panel.getByTestId("bot-action")).toHaveCount(1);
    await expect(panel.getByTestId("bot-chat")).toContainText(`${DROPPED_LINE}${words}`);
  });
}

test("Bot assign card: an id read for an earlier answer counts, and a proposal of a kind that is not allowed is one line", async ({ page }) => {
  await boot(page, { ...desk(), botAnswer: { reply: "Đã đọc.", seen: SEEN } } as any);
  const panel = await openBot(page);
  await say(panel, "xem VIEC-A");
  await expect(panel.getByTestId("bot-turn-bot")).toContainText("Đã đọc.");
  await setFake(page, { botAnswer: { reply: "Đề xuất.", actions: [assign()], seen: [], unknown: 1 } });
  await say(panel, "giao đi");
  await expect(card(panel)).toContainText(`sang ${toAgent(AG.avail)}`);
  await expect(panel.getByTestId("bot-chat")).toContainText(NOT_ALLOWED);
  await expect(panel.getByTestId("bot-chat")).not.toContainText(NOT_READ);
});

test("Bot assign card: a start that waits for a place is said, and approving still assigns", async ({ page }) => {
  const viec = { cards: [itemA(), itemW()], details: detail() };
  const c = card(await offer(page, [assign()], desk({}, { viec, places: { local: line([waiting("tk-1")]) } })));
  await expect(waitsLine(c)).toHaveText(WAITS);
  await approve(page, c);
  await over(c, ASSIGNED);
  await expect(waitsLine(c)).toHaveCount(0);
});

test("Bot assign card: a start that waits is said on an open card only, not on a replaced or a dismissed one", async ({ page }) => {
  const viec = { cards: [itemA(), itemW()], details: detail() };
  const panel = await offer(page, [assign()], desk({}, { viec, places: { local: line([waiting("tk-1")]) } }));
  await setFake(page, { botAnswer: { reply: "Đề xuất khác.", actions: [assign({ to: { kind: "agent", id: AG.avail2 } })], seen: SEEN } });
  await say(panel, "người khác đi");
  await expect(waitsLine(card(panel, 1))).toHaveText(WAITS);
  await expect(card(panel)).toContainText(STALE);
  await expect(waitsLine(card(panel))).toHaveCount(0);
  await settle(page, no(card(panel, 1)));
  await push(no(card(panel, 1)));
  await expect(card(panel, 1)).toContainText(DECLINED);
  await expect(waitsLine(card(panel, 1))).toHaveCount(0);
});

test("Bot assign card: a start that waits for another Việc is not said", async ({ page }) => {
  const viec = { cards: [itemA(), itemW()], details: detail() };
  const c = card(await offer(page, [assign()], desk({}, { viec, places: { local: line([waiting("tk-9")]) } })));
  await expect(change(c)).toBeVisible();
  await expect(waitsLine(c)).toHaveCount(0);
});

for (const [why, over_] of [
  ["a host with no queue to read", { places: undefined }],
  [
    "a list of the Việc's Lượt giao that was cut",
    { viec: { cards: [itemA(), itemW()], details: { "wi-a": { ...detail()["wi-a"], tasks: [], cut: ["tasks"] } } } },
  ],
] as const) {
  test(`Bot assign card: ${why} is said as a queue not read, and approving still assigns`, async ({ page }) => {
    const c = card(await offer(page, [assign()], desk({}, over_ as any)));
    await expect(waitsLine(c)).toHaveText(QUEUE_UNREAD);
    await approve(page, c);
    await over(c, ASSIGNED);
  });
}

// The click reads again, and judges the card against what it showed.
/** Changes what the fake holds, in the page. */
const onState = async (page: Page, change: (state: any) => unknown) => (await page.evaluateHandle(() => (window as any).__fake.state)).evaluate(change);
for (const [what, change] of [
  ["its title changed", (s: any) => (s.viec.cards[0].item.title = "Title a2")],
  ["its state changed", (s: any) => (s.viec.cards[0].item.status = "doing")],
  ["a name was typed as its assignee", (s: any) => (s.viec.cards[0].item.assignee = "Lan")],
  ["its target changed", (s: any) => (s.viec.cards[0].item.assigneeTarget = { kind: "agent", id: "ba" })],
  ["its repo changed", (s: any) => (s.viec.cards[0].item.repo = "/r/web")],
  ["the target got another name", (s: any) => (s.hostRoles = s.hostRoles.map((r: any) => (r.id === "po" ? { ...r, name: "Khác" } : r)))],
] as const) {
  test(`Bot assign card: the click finds that ${what}: the card is old and nothing is sent`, async ({ page }) => {
    const c = card(await offer(page, [assign()]));
    await onState(page, change);
    await approve(page, c);
    await over(c, STALE);
    expect(await edits(page)).toHaveLength(0);
  });
}

for (const [what, change] of [
  ["a start now waits", (s: any) => (s.places.local.waiting = [{ request: "pr-1", task: "tk-1", askedAt: "2026-12-30T09:00:00Z" }])],
  ["the queue cannot be read any more", (s: any) => (s.hostFault = { local: { host_place_list: { error: "mất kết nối tới host" } } })],
] as const) {
  test(`Bot assign card: the click finds that ${what}: nothing is sent`, async ({ page }) => {
    const c = card(await offer(page, [assign()], desk({}, { viec: { cards: [itemA(), itemW()], details: detail() } })));
    await expect(c).not.toContainText(WAITS);
    await onState(page, change);
    await approve(page, c);
    await over(c, STALE);
    expect(await edits(page)).toHaveLength(0);
  });
}

test("Bot assign card: the click finds that the target was paused: nothing is sent", async ({ page }) => {
  const c = card(await offer(page, [assign()]));
  await onState(page, (s) => (s.agentDefs.agents.find((a: any) => a.role === "po").state = "paused"));
  await approve(page, c);
  await over(c, STALE);
  expect(await edits(page)).toHaveLength(0);
});

test("Bot assign card: a Việc that changes while the command is out is refused by the host: old, and not sent again", async ({ page }) => {
  const c = card(await offer(page, [assign()], desk({}, { hostFault: { local: { host_item_edit: { delayMs: 5000 } } } })));
  await approve(page, c);
  await expect.poll(async () => (await edits(page)).length).toBe(1);
  await changeItem(page, { title: "Title a2" });
  await page.clock.runFor(6000);
  await over(c, STALE_ASK);
  await expect(c).not.toContainText("not as shown");
  expect((await storedItem(page)).assigneeTarget).toBeUndefined();
  expect(await edits(page)).toHaveLength(1);
});

const SAID = "lời của host";
for (const [name, error, words] of [
  ...["invalid_args", "not_found", "forbidden", "host_too_old", "not_local"].map((code) => [code, { code, message: SAID }, `${REFUSED}${SAID}`] as const),
  ["an internal error", { code: "internal", message: SAID }, UNKNOWN],
  ["no host", { code: "no_host", message: SAID }, UNKNOWN],
  ["a lost link", "mất kết nối tới host", UNKNOWN],
] as const) {
  test(`Bot assign card: the command answers ${name}: the card says so, is over, and stays so after a reload`, async ({ page }) => {
    const c = card(await offer(page, [assign()]));
    await setFake(page, { hostFault: { local: { host_item_edit: { error: error as any } } } });
    await approve(page, c);
    await over(c, words);
    await expect(c.getByText(LOOK_ITEM)).toHaveCount(words === UNKNOWN ? 1 : 0);
    await reload(page);
    await over(c, words);
    await expect(c.getByText(LOOK_ITEM)).toHaveCount(words === UNKNOWN ? 1 : 0);
    expect(await edits(page)).toHaveLength(0);
  });
}

test("Bot assign card: off in its first second, then two quick clicks give one command, marked on disk before it is sent", async ({ page }) => {
  const panel = await offer(page, [assign()], desk({}, { hostFault: { local: { host_item_edit: { never: true } } } }));
  const c = card(panel);
  await expect(yes(c)).toHaveAttribute("aria-disabled", "true");
  await push(yes(c));
  expect(await edits(page)).toHaveLength(0);
  await page.evaluate(() => {
    const tauri = (window as any).__TAURI_INTERNALS__;
    const invoke = tauri.invoke;
    tauri.invoke = (cmd: string, ...rest: unknown[]) => {
      if (cmd === "host_item_edit") (window as any).__atSend = localStorage.getItem("iketerm.bot");
      return invoke(cmd, ...rest);
    };
  });
  await settle(page, yes(c));
  await yes(c).dblclick({ force: true });
  await push(yes(c));
  await page.clock.runFor(60_000);
  expect(await edits(page)).toHaveLength(1);
  expect(JSON.parse(await page.evaluate(() => (window as any).__atSend)).pressing).toEqual(["1:0"]);
  await reload(page);
  await over(c, UNKNOWN);
  expect(await edits(page)).toHaveLength(0);
});

for (const changed of [false, true]) {
  test(`Bot assign card: a card kept from an earlier launch is judged again at the click${changed ? ", and is old if the Việc changed" : ""}`, async ({
    page,
  }) => {
    const viec = { cards: [itemA(), itemW()], details: detail() };
    const c = card(await offer(page, [assign()], desk({}, { viec, places: { local: line([waiting("tk-1")]) } })));
    await reload(page);
    await expect(change(c)).toHaveText(`Từ không có người nhận sang ${toAgent(AG.avail)}`);
    await expect(waitsLine(c)).toHaveText(WAITS);
    await expect(reasonBox(c)).toHaveText(`${REASON}Đang rảnh.`);
    if (changed) {
      // the detail the fixture holds is a copy of the Việc: drop it, so that the click reads the Việc as it is now
      await onState(page, (state) => delete state.viec.details);
      await changeItem(page, { title: "Title a2" });
    }
    await approve(page, c);
    await over(c, changed ? STALE : ASSIGNED);
    expect(await edits(page)).toHaveLength(changed ? 0 : 1);
  });
}

test("Bot assign card: Bỏ qua sends nothing, and the same card proposed again is folded, also when it was dismissed while the bot answered", async ({
  page,
}) => {
  const panel = await offer(page, [assign()]);
  await setFake(page, { hostFault: { local: { bot_ask: { delayMs: 30_000 } } } });
  await say(panel, "nữa đi");
  await settle(page, no(card(panel)));
  await push(no(card(panel)));
  await expect(card(panel)).toContainText(DECLINED);
  await page.clock.runFor(31_000);
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  await expect(panel.getByTestId("bot-action")).toHaveCount(1);
  await expect(panel.getByTestId("bot-chat")).toContainText(`${DROPPED_LINE}bạn đã bỏ qua đề xuất giao VIEC-A này`);
  expect(await edits(page)).toHaveLength(0);
});

test("Bot assign card: one Việc has one open card: the earlier one is old and has no button", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  await setFake(page, { botAnswer: { reply: "Đề xuất khác.", actions: [assign({ to: { kind: "agent", id: AG.avail2 } })], seen: SEEN } });
  await say(panel, "người khác đi");
  await expect(panel.getByTestId("bot-action")).toHaveCount(2);
  await expect(card(panel)).toContainText(STALE);
  await expect(card(panel).getByRole("button")).toHaveCount(0);
  await approve(page, card(panel, 1));
  await over(card(panel, 1), ASSIGNED);
});

test("Bot assign card: a new conversation started while the click reads sends nothing", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  await onState(page, (s) => (s.viec.detailDelayMs = 3000));
  const reads = await count(page, "host_item_detail");
  await approve(page, card(panel));
  await expect.poll(() => count(page, "host_item_detail")).toBeGreaterThan(reads);
  await panel.getByRole("button", { name: "Cuộc trò chuyện mới" }).click();
  await page.clock.runFor(10_000);
  await expect(panel.getByTestId("bot-action")).toHaveCount(0);
  expect(await edits(page)).toHaveLength(0);
});

for (const open of [false, true]) {
  test(`Bot assign card: Mở Việc opens the Việc ${open ? "with the Agents view already open" : "from the terminal"}, and again after it is closed`, async ({
    page,
  }) => {
    const panel = await offer(page, [assign()]);
    if (open) {
      await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Agents" }).click();
      await page.clock.runFor(1000);
    }
    const c = card(panel);
    await approve(page, c);
    await over(c, ASSIGNED);
    const opened = page.getByTestId("viec-detail");
    for (let time = 0; time < 2; time++) {
      await page.clock.runFor(1100);
      await openIt(c).click();
      await page.clock.runFor(1000);
      await expect(opened).toContainText("VIEC-A");
      await page.keyboard.press("Escape");
      await page.clock.runFor(1000);
      await expect(opened).toHaveCount(0);
    }
    expect(await edits(page)).toHaveLength(1);
  });
}

test("Bot assign card: what the model is told later of the card holds ids only, no title and no reason", async ({ page }) => {
  const toTeam = assign({ to: { kind: "team", id: ID.team }, reason: "LY-DO-RIENG" });
  const panel = await offer(page, [toTeam], desk({ title: "TIEU-DE-RIENG" }));
  await approve(page, card(panel));
  await over(card(panel), ASSIGNED);
  await setFake(page, { botAnswer: { reply: "Rồi." } });
  await say(panel, "xong chưa?");
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(2);
  const told = JSON.stringify((await callsTo(page, "bot_ask"))[1].args.conversation);
  for (const id of ["wi-a", ID.team]) expect(told).toContain(id);
  for (const word of ["TIEU-DE-RIENG", "LY-DO-RIENG"]) expect(told).not.toContain(word);
});

test("Bot assign card: a later card that arrives while the click reads takes the place of the one pressed: nothing is sent", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  await onState(page, (s) => (s.viec.detailDelayMs = 30_000));
  const reads = await count(page, "host_item_detail");
  await approve(page, card(panel));
  await expect.poll(() => count(page, "host_item_detail")).toBeGreaterThan(reads);
  await onState(page, (s) => (s.viec.detailDelayMs = 0));
  await setFake(page, { botAnswer: { reply: "Đề xuất khác.", actions: [assign({ to: { kind: "agent", id: AG.avail2 } })], seen: SEEN } });
  await say(panel, "người khác đi");
  await expect(panel.getByTestId("bot-action")).toHaveCount(2);
  await page.clock.runFor(31_000);
  await expect(card(panel)).toContainText(STALE);
  expect(await edits(page)).toHaveLength(0);
  await approve(page, card(panel, 1));
  await over(card(panel, 1), ASSIGNED);
});

test("Bot assign card: a read that fails at the click sends nothing and keeps the card to be pressed again", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  const c = card(panel);
  await setFake(page, { hostFault: { local: { host_item_detail: { error: "mất kết nối tới host" } } } });
  await approve(page, c);
  await expect(panel).toContainText("mất kết nối tới host");
  await expect(decisions(c)).toHaveCount(2);
  expect(await edits(page)).toHaveLength(0);
  await setFake(page, { hostFault: {} });
  await approve(page, c);
  await over(c, ASSIGNED);
});

test("Bot assign card: Dừng while the card's reads are out shows no answer and no card", async ({ page }) => {
  await page.clock.install();
  const viec = { cards: [itemA(), itemW()], detailDelayMs: 30_000 };
  await boot(page, { ...desk({}, { viec }), botAnswer: { reply: "Đề xuất.", actions: [assign()], seen: SEEN } } as any);
  const panel = await openBot(page);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await say(panel, "giao giúp");
  await expect.poll(() => count(page, "host_item_detail")).toBeGreaterThan(0);
  await panel.getByRole("button", { name: "Dừng" }).click();
  await page.clock.runFor(31_000);
  await expect(panel.getByRole("button", { name: "Dừng" })).toHaveCount(0);
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(0);
  await expect(panel.getByTestId("bot-action")).toHaveCount(0);
});

test("Bot assign card: Bỏ qua by keyboard, not in the first second, then Enter on one card and Space on the next", async ({ page }) => {
  const panel = await offer(page, [assign(), GOOD]);
  await no(card(panel)).focus();
  await page.keyboard.press("Enter");
  await expect(decisions(card(panel))).toHaveCount(2);
  for (const [n, key] of [
    [0, "Enter"],
    [1, "Space"],
  ] as const) {
    await settle(page, no(card(panel, n)));
    await no(card(panel, n)).focus();
    await page.keyboard.press(key);
    await expect(card(panel, n)).toContainText(DECLINED);
    // the button is gone: the focus stays on the card
    await expect(card(panel, n)).toBeFocused();
    await expect(openIt(card(panel, n))).toBeVisible();
  }
  expect(await edits(page)).toHaveLength(0);
});

test("Bot assign card: Mở Việc that cannot read the Việc says why and stays where it was", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  await approve(page, card(panel));
  await over(card(panel), ASSIGNED);
  await setFake(page, { hostFault: { local: { host_item_detail: { error: "mất kết nối tới host" } } } });
  await page.clock.runFor(1100);
  await openIt(card(panel)).click();
  await expect(panel).toContainText("mất kết nối tới host");
  await expect(page.getByTestId("viec-detail")).toHaveCount(0);
});

test("Bot assign card: in English, every word of a card is English, also of cards kept from an earlier launch and of how they end", async ({ page }) => {
  const shown = (key: string, over_: object = {}) => ({
    status: "todo",
    rev: 1,
    title: `Title ${key}`,
    assignee: null,
    assigneeKind: null,
    assigneeId: null,
    repo: PATH.app,
    ...over_,
  });
  const stored_ = (key: string, over_: object = {}) => ({
    type: "assign",
    item: `wi-${key}`,
    to: TO,
    reason: "Is free.",
    key: `VIEC-${key.toUpperCase()}`,
    toName: ownName(AG.avail),
    waits: false,
    shown: shown(key),
    ...over_,
  });
  const keys = ["a", "b", "c", "d", "e", "f", "g"];
  const actions = keys.map((k) => stored_(k));
  actions[1] = stored_("b", { waits: true });
  actions[2] = stored_("c", { waits: null });
  actions[4] = stored_("e", { waits: true, shown: shown("e", { assignee: "Lan", repo: null }) });
  actions[5] = stored_("f", { waits: null, shown: shown("f", { assignee: "Core", assigneeKind: "team", assigneeId: ID.team }) });
  const turns = [
    { from: "user", text: "q" },
    {
      from: "bot",
      text: "a",
      actions,
      refused: [
        { text: "bạn đã bỏ qua đề xuất giao {key} này", params: { key: "VIEC-A" } },
        { text: "Bot đề xuất việc mà bot không được đề xuất" },
        { text: "Bot nhắc tới một mục mà nó chưa đọc" },
      ],
    },
  ];
  const kept = { turns, done: {}, watch: [], declined: ["1:4"], pressing: ["1:5"] };
  await english(page);
  // the clock of `asked`: a press waits out the second a card is off after it moved
  await page.addInitScript(() => ((window as any).__frame = window.requestAnimationFrame.bind(window)));
  await page.clock.install();
  await page.addInitScript((v) => localStorage.setItem("iketerm.bot", v), JSON.stringify(kept));
  await boot(page, desk({}, { viec: { cards: keys.map((k) => viecCard(`wi-${k}`, "todo", { repo: PATH.app, repoId: REPO.app })) } }) as any);
  await page.keyboard.press("Meta+Shift+KeyK");
  const panel = page.getByTestId("bot-panel");
  const chat = panel.getByTestId("bot-chat");
  await expect(panel.getByTestId("bot-action")).toHaveCount(keys.length);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const press = async (n: number, name: string) => {
    const button = card(panel, n).getByRole("button", { name, exact: true });
    await settle(page, button);
    await push(button);
  };
  for (const words of [
    "you dismissed this proposal to assign VIEC-A",
    "The bot proposed something it is not allowed to propose",
    "The bot named an item it has not read",
  ])
    await expect(chat).toContainText(words);
  await expect(card(panel)).toContainText("Assign a Task");
  await expect(card(panel)).toContainText("To do");
  await expect(change(card(panel))).toHaveText(`From no assignee to Agent ${ownName(AG.avail)} (${AG.avail})`);
  await expect(reasonBox(card(panel))).toHaveText("The bot's reason, for reference onlyIs free.");
  await expect(card(panel, 4)).toContainText("No repo");
  await expect(card(panel, 4)).toContainText("Dismissed");
  await expect(change(card(panel, 4))).toContainText("From Person Lan to Agent ");
  await expect(change(card(panel, 5))).toContainText(`From Team Core (${ID.team}) to Agent `);
  await expect(card(panel, 5)).toContainText("Result unknown");
  await expect(card(panel, 5)).toContainText("Open the Task and look before you ask the bot again.");
  await expect(waitsLine(card(panel, 1))).toHaveText("The agent task of this Task that waits for a place to run will be dropped.");
  await expect(waitsLine(card(panel, 2))).toHaveText(
    "The queue for a place to run could not be read. Any agent task of this Task that waits in it will be dropped.",
  );
  for (const n of [4, 5]) await expect(waitsLine(card(panel, n))).toHaveCount(0);
  // how a card ends is said in English too
  const approveAt = async (n: number, words: string) => {
    await press(n, "Approve");
    await expect(card(panel, n)).toContainText(words);
    await expect(card(panel, n).getByRole("button", { name: "Open Task" })).toBeVisible();
  };
  await approveAt(0, "Assigned VIEC-A");
  await onState(page, (s) => (s.viec.cards[1].item.title = "Other"));
  await approveAt(1, "Out of date");
  await setFake(page, { hostFault: { local: { host_item_edit: { error: { code: "changed", message: "x" } as any } } } });
  await approveAt(2, "Out of date. Ask the bot again.");
  await setFake(page, { hostFault: { local: { host_item_edit: { error: { code: "forbidden", message: "host says" } as any } } } });
  await approveAt(3, "Could not assign: host says");
  await press(6, "Dismiss");
  await expect(card(panel, 6)).toContainText("Dismissed");
  await expect(chat).not.toContainText(/[À-ỹĐđ]/);
});

test("Bot assign card: a panel closed while the click reads sends nothing and the card stays open, also when a newer card came after", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  const clickThenClose = async () => {
    await onState(page, (state) => (state.viec.detailDelayMs = 5000));
    const reads = await count(page, "host_item_detail");
    await approve(page, card(panel));
    await expect.poll(() => count(page, "host_item_detail")).toBeGreaterThan(reads);
    await panel.getByRole("button", { name: "Đóng panel Bot" }).click();
    await expect(panel).toHaveCount(0);
    await onState(page, (state) => (state.viec.detailDelayMs = 0));
    await openBot(page);
  };
  await clickThenClose();
  await page.clock.runFor(6000);
  await expect(decisions(card(panel))).toHaveCount(2);
  expect(await edits(page)).toHaveLength(0);
  expect(JSON.parse(await stored(page)).pressing).toEqual([]);
  // again, and before the reads end the bot proposes another assignee for the Việc
  await clickThenClose();
  await setFake(page, { botAnswer: { reply: "Đề xuất khác.", actions: [assign({ to: { kind: "agent", id: AG.avail2 } })], seen: SEEN } });
  await say(panel, "người khác đi");
  await expect(panel.getByTestId("bot-action")).toHaveCount(2);
  await page.clock.runFor(6000);
  await expect(card(panel)).toContainText(STALE);
  expect(await edits(page)).toHaveLength(0);
  await approve(page, card(panel, 1));
  await over(card(panel, 1), ASSIGNED);
  expect((await edits(page)).map((call) => (call.args as any).args.assigneeTarget.id)).toEqual([AG.avail2]);
});

test("Bot assign card: a card made in Vietnamese is still true after the language is changed, and is sent", async ({ page }) => {
  // a use for the whole department: its name holds words of the app
  const fake = desk({}, { uses: [ikeUse({ team: null })] });
  const c = card(await offer(page, [assign({ to: { kind: "use", id: ID.use } })], fake));
  await expect(change(c)).toContainText("cả phòng ban");
  await page.evaluate(() => localStorage.setItem("iketerm.lang", "en"));
  await reload(page);
  const approveButton = c.getByRole("button", { name: "Approve", exact: true });
  await settle(page, approveButton);
  await push(approveButton);
  await expect(c).toContainText("Assigned VIEC-A");
  expect(await edits(page)).toHaveLength(1);
});

test("Bot assign card: a read that does not answer in 10 seconds gives the reply without the card", async ({ page }) => {
  await page.clock.install();
  await boot(page, {
    ...desk({}, { hostFault: { local: { host_item_detail: { never: true } } } }),
    botAnswer: { reply: "Đề xuất.", actions: [assign()], seen: SEEN },
  } as any);
  const panel = await openBot(page);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await say(panel, "giao giúp");
  await expect.poll(() => count(page, "host_item_detail")).toBeGreaterThan(0);
  await page.clock.runFor(9000);
  await expect(panel.getByTestId("bot-turn-bot")).toHaveCount(0);
  await page.clock.runFor(2000);
  await expect(panel.getByTestId("bot-turn-bot")).toContainText("Đề xuất.");
  await expect(panel.getByTestId("bot-chat")).toContainText(`${DROPPED_LINE}không đọc được Việc hoặc người nhận: ${NOT_READY}`);
  await expect(panel.getByTestId("bot-action")).toHaveCount(0);
});

test("Bot assign card: a click whose reads do not answer in 10 seconds says the host is not ready and keeps the card open", async ({ page }) => {
  const panel = await offer(page, [assign()]);
  const c = card(panel);
  await setFake(page, { hostFault: { local: { host_item_detail: { never: true } } } });
  await approve(page, c);
  await page.clock.runFor(11_000);
  await expect(panel).toContainText(NOT_READY);
  await expect(decisions(c)).toHaveCount(2);
  expect(await edits(page)).toHaveLength(0);
  await setFake(page, { hostFault: {} });
  await approve(page, c);
  await over(c, ASSIGNED);
});

test("Bot assign card: a card already decided in a second copy of the app is not written over by the click's own read", async ({ page }) => {
  const c = card(await offer(page, [assign()]));
  // the second copy assigned the Việc and stored how its card ended
  await page.evaluate((words) => {
    const kept = JSON.parse(localStorage.getItem("iketerm.bot")!);
    localStorage.setItem("iketerm.bot", JSON.stringify({ ...kept, done: { ...kept.done, "1:0": words } }));
  }, ASSIGNED);
  await changeItem(page, { assignee: ownName(AG.avail), assigneeTarget: TO });
  await approve(page, c);
  await expect(page.getByTestId("bot-panel")).toContainText(NOT_SENT);
  expect(JSON.parse(await stored(page)).done).toEqual({ "1:0": ASSIGNED });
  expect(await edits(page)).toHaveLength(0);
});
