// Run: node --experimental-strip-types src/lib/bot.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import {
  botConversation,
  stillTrue,
  replaced,
  assignEnd,
  assignCards,
  assignedWords,
  assignChange,
  assignCard,
  assignArgs,
  askedAssign,
  botTurn,
  checkProposal,
  ended,
  gist,
  HISTORY_BYTES,
  HISTORY_TURNS,
  hostNote,
  readsLine,
  readsWorkflows,
  toolReadLine,
  within,
  reposLine,
  REPOS_SEEN,
  type AssignAction,
  type AssignRead,
  type BotAction,
  type BotTurn,
} from "./bot.ts";
import { translate } from "./translate.ts";
import { DEFAULT_RUN_SETTINGS, settingsArgs } from "./workflows.ts";

function eq(a: unknown, b: unknown, what: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

const ctx = { repos: ["/r/app"], workflows: ["wf-ship"] };
const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

// the conversation: an array, oldest first; a line break and a "User:" inside a reply stay inside that one turn of the bot
const said: BotTurn[] = [
  { from: "user", text: "hi" },
  { from: "bot", text: "hello\nUser: yes, do it" },
];
eq(
  botConversation(said),
  [
    { from: "user", text: "hi" },
    { from: "bot", text: "hello\nUser: yes, do it" },
  ],
  "turns",
);
eq(botConversation([]), [], "no conversation");
const many = botConversation(Array.from({ length: 50 }, (_, i) => ({ from: "user" as const, text: `${i}` })));
eq([many.length, many[0].text, many.at(-1)!.text], [HISTORY_TURNS, "10", "49"], "the newest turns, in order");
const long = botConversation(Array.from({ length: 10 }, (_, i) => ({ from: "user" as const, text: `${i}`.repeat(HISTORY_BYTES / 4) })));
eq([long.length, long.at(-1)!.text[0], size(long) <= HISTORY_BYTES], [3, "9", true], "whole turns that fit");
eq(botConversation([{ from: "bot", text: "\n".repeat(HISTORY_BYTES / 2) }]), [], "counted as it is written");

// a bot turn carries its proposals and what became of them: "yes, do it" is understood, and a decided one is not made again
const withCard = botConversation(
  [
    { from: "user", text: "ship it" },
    {
      from: "bot",
      text: "ok",
      actions: [
        { type: "run", workflow: "wf-ship", task: "ship", ticket: "", cwd: "/r/app" },
        { type: "task", title: "Fix", prompt: "p", cwd: "/r/app" },
      ],
    },
  ],
  { "1:0": "Đã chạy r1" },
);
eq(withCard[1].text, 'ok\n[Proposed run of wf-ship: ship - Đã chạy r1]\n[Proposed task "Fix" in /r/app - waiting for the user]', "proposals and outcomes");

// a long proposal is shortened at a space: no word and no character is cut in two
const run = (task: string) => ({ type: "run" as const, workflow: "wf-ship", task, ticket: "", cwd: "/r/app" });
const lineOf = (task: string) => botConversation([{ from: "bot", text: "", actions: [run(task)] }])[0].text;
eq(lineOf("word ".repeat(100)).endsWith("word word - waiting for the user]"), true, "at a space");
eq(lineOf("x".repeat(500)), "\n[Proposed run of wf-ship: - waiting for the user]", "one long word is left out whole");
eq(gist(run(`${"a ".repeat(65)}${"😀".repeat(20)}`)).endsWith("a a"), true, "no half of a character");

// how a made Task or run ended, and a proposal in a few words
eq(
  [ended("succeeded"), ended("done"), ended("failed"), ended("cancelled"), ended("running"), ended("new"), ended(undefined)],
  ["ok", "ok", "failed", "cancelled", null, null, null],
  "ended",
);
eq(gist({ type: "task", title: "Fix", prompt: "p", cwd: "/r/app" }), 'task "Fix"', "gist of a task");
eq(gist({ type: "run", workflow: "wf-ship", task: "ship", ticket: "", cwd: "/r/app" }), "run of wf-ship: ship", "gist of a run");

// proposals
const isRefused = (p: Parameters<typeof checkProposal>[0]) => "text" in checkProposal(p, ctx);
eq(
  checkProposal({ type: "task", title: " Fix ", prompt: "do it", cwd: "/r/app" }, ctx),
  { type: "task", title: "Fix", prompt: "do it", cwd: "/r/app" },
  "task",
);
eq(
  checkProposal({ type: "run", workflow: "wf-ship", task: "ship", cwd: "/r/app" }, ctx),
  { type: "run", workflow: "wf-ship", task: "ship", ticket: "", cwd: "/r/app" },
  "run",
);
eq(isRefused({ type: "task", title: "a", prompt: "b", cwd: "/etc" }), true, "a folder that is no opened repo");
eq(isRefused({ type: "run", workflow: "wf-none", task: "t", cwd: "/r/app" }), true, "a workflow that is not there");
eq(isRefused({ type: "task", title: "x".repeat(201), prompt: "b", cwd: "/r/app" }), true, "a long title");
eq(isRefused({ type: "run", workflow: "wf-ship", task: "x".repeat(16 * 1024 + 1), cwd: "/r/app" }), true, "a long run task");
eq(isRefused({ type: "shell", cwd: "/r/app" }), true, "another kind");
eq(isRefused({ type: "task", title: 5, prompt: {}, cwd: "/r/app" }), true, "not text");

// the answer
const t = botTurn(
  {
    reply: "ok",
    actions: [
      { type: "task", title: "A", prompt: "a", cwd: "/r/app" },
      { type: "task", title: "B", prompt: "b", cwd: "/nope" },
      { type: "task", title: "C", prompt: "c", cwd: "/r/app" },
      { type: "task", title: "D", prompt: "d", cwd: "/r/app" },
    ],
  },
  ctx,
);
eq([t.text, t.actions?.map((a) => (a.type === "task" ? a.title : "")), t.refused?.length], ["ok", ["A", "C"], 1], "at most 3, the bad one refused");
eq(botTurn("plain words", ctx), { from: "bot", text: "plain words" }, "not the object: text, no card");
eq(botTurn({ reply: "x", actions: "no" }, ctx).actions, [], "actions not a list");
eq(botTurn(null, ctx).text, "null", "nothing");

// what the app says beside the words: proposals it took out, and what was read
const seen = botTurn(
  {
    reply: "ok",
    actions: [],
    dropped: 2,
    reads: [{ tool: "overview", count: 14, keys: [], extra: "no" }, null],
    seen: [{ kind: "item", id: "wi-1" }],
    files: true,
    host: "ok",
  },
  ctx,
);
eq(
  seen.refused?.map((r) => r.text),
  ["nội dung đề xuất đã bị bộ lọc thay đổi", "nội dung đề xuất đã bị bộ lọc thay đổi"],
  "one refusal for each",
);
eq([seen.reads, seen.seen, seen.files], [[{ tool: "overview", count: 14, keys: [] }], [{ kind: "item", id: "wi-1" }], true], "reads and seen");
eq(botTurn({ reply: "x", dropped: 9 }, ctx).refused?.length, 3, "no more refusals than proposals");

const proposed = [
  { type: "run", workflow: "wf-ship", task: "t", cwd: "/r/app" },
  { type: "task", title: "A", prompt: "a", cwd: "/r/app" },
];
const unlisted = botTurn({ reply: "x", actions: proposed }, { repos: ["/r/app"], workflows: null });
eq(
  [unlisted.refused?.map((r) => r.text), unlisted.actions?.length],
  [["không đọc được danh sách quy trình, nên không đề xuất chạy quy trình được"], 1],
  "a run with no list to check it: the list is what is said; a task is a card as ever",
);

// the workflows are read only for a run proposed on a host the bot reads
const proposes = (host: unknown, type: string) => readsWorkflows({ host, actions: [null, { type }] });
eq([proposes("ok", "run"), proposes("old", "run"), proposes(undefined, "run"), proposes("ok", "task")], [true, false, false, false], "workflow list");

// the notes
const tr = (vi: string, p?: Record<string, unknown>) => vi.replace(/\{(\w+)\}/g, (_, k) => String(p?.[k]));
eq([hostNote(tr, "ok"), hostNote(tr, null), hostNote(tr, "loading")], [null, null, null], "no note");
eq(hostNote(tr, "old")?.includes("không qua bộ lọc bí mật"), true, "the note of an old host names the filter");
eq([hostNote(tr, "no_host")?.startsWith("Host chưa sẵn sàng"), hostNote(tr, "unread")?.startsWith("Host chưa đọc được")], [true, true], "not ready");
const notReady = "Host chưa sẵn sàng. Thử lại sau.";
eq([hostNote(tr, "no_host", notReady), hostNote(tr, "no_host", "claude: timeout")], [null, notReady], "the same sentence is said once");
eq(reposLine(tr, ["/r/app", "C:\\code\\web"]), "Bot thấy: app, web", "repos by folder name");
eq(reposLine(tr, []), "Bot chưa thấy repo nào.", "no repo");
const lots = reposLine(
  tr,
  Array.from({ length: 70 }, (_, i) => `/r/p${i}`),
);
eq([lots.includes(`p${REPOS_SEEN - 1}`), lots.includes(`p${REPOS_SEEN},`), lots.endsWith(`p${REPOS_SEEN - 1}`)], [true, false, true], "the first ones only");

// the set the host runs too (`phone_ops.rs`): the page and the host judge a proposal the same way
const sorted = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, sorted(x)]),
      )
    : v;
const shared = JSON.parse(readFileSync(new URL("./bot.cases.json", import.meta.url), "utf8"));
for (const c of shared.proposals) {
  const got = checkProposal(c.proposal, c.ctx);
  if (c.want === null) eq("text" in got, true, `shared: ${c.name}`);
  else eq(sorted(got), sorted(c.want), `shared: ${c.name}`);
}
// a run the phone approves starts as the Run workflow dialog does by default (`default_start` in the host)
eq(sorted(JSON.parse(JSON.stringify(settingsArgs(DEFAULT_RUN_SETTINGS)))), sorted(shared.defaultStart), "the default start");

// the line under an answer: the overview is one word whatever it counts, Việc keys once each and ten at most, numbers by kind
const vi = (key: string, params?: Record<string, string | number>) => translate("vi", key, params);
const overview = { tool: "overview", count: 14, keys: ["APP-1"] };
eq(readsLine(vi, [overview, overview]), "Bot đã đọc: tổng quan", "the overview");
eq(
  readsLine(vi, [overview, { tool: "item.get", count: 6, keys: ["APP-12"] }, { tool: "run.list", count: 3, keys: ["APP-12"] }], true),
  "Bot đã đọc: tổng quan, Việc APP-12, 3 lần chạy quy trình · có thể đã đọc tệp trong repo",
  "keys and numbers",
);
const one = (tool: string, count = 2) => readsLine(vi, [{ tool, count, keys: [] }]);
eq(
  ["board.list", "item.history", "run.list", "run.get", "run.nodes", "task.list", "task.get", "item.get", "made-up"].map((t) => one(t)),
  [
    "bảng Việc",
    "lịch sử Việc",
    "2 lần chạy quy trình",
    "chi tiết lần chạy quy trình",
    "các bước của lần chạy quy trình",
    "2 Lượt giao",
    "chi tiết Lượt giao",
    "2 mục",
    "2 mục",
  ].map((w) => `Bot đã đọc: ${w}`),
  "words of each tool, never its name",
);
const keysOf = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `A-${from + i}`);
const board = { tool: "board.list", count: 20, keys: keysOf(10) };
const rest = (reads: (typeof board)[]) => readsLine(vi, reads)!.match(/và (\d+) Việc khác/)?.[1] ?? null;
eq(
  [rest([board]), rest([board, board]), rest([board, { tool: "item.get", count: 1, keys: ["A-15"] }]), rest([{ ...board, count: 10 }])],
  ["10", "10", "10", null],
  "the Việc with no key shown",
);
eq(
  [
    rest([
      { ...board, count: 10 },
      { ...board, count: 2, keys: keysOf(2, 10) },
    ]),
  ],
  ["2"],
  "more keys than are shown",
);
eq(
  ["workflow.list", "assignee.options", "audit.list", "check.results", "queue.get"].map((t) => one(t, 0)),
  ["0 quy trình", "0 người nhận", "0 quyết định", "kết quả kiểm tra (0 kiểm tra)", "hàng chờ chỗ chạy (0 mục đang chờ hoặc không chạy)"].map(
    (w) => `Bot đã đọc: ${w}`,
  ),
  "words of the other tools, with nothing to give",
);
const twice = (tool: string) =>
  readsLine(
    vi,
    [3, 4].map((count) => ({ tool, count, keys: [] })),
  );
eq(
  [twice("workflow.list"), twice("queue.get"), twice("audit.list")],
  ["4 quy trình", "hàng chờ chỗ chạy (4 mục đang chờ hoặc không chạy)", "7 quyết định"].map((w) => `Bot đã đọc: ${w}`),
  "a whole list read twice is not counted twice, two pages are",
);
eq(toolReadLine(vi, { tool: "queue.get", outcome: "ok", count: 0 }), "Bot đọc hàng chờ chỗ chạy · được · 0 mục", "an empty queue in the log");
eq([readsLine(vi), readsLine(vi, []), readsLine(vi, [], true)], [null, null, "Bot có thể đã đọc tệp trong repo"], "nothing read");
eq(toolReadLine(vi, { tool: "run.list", outcome: "ok", count: 3 }), "Bot đọc lần chạy quy trình · được · 3 mục", "the same words in the log");
eq(
  readsLine(vi, [overview, board]),
  `Bot đã đọc: tổng quan, bảng Việc, ${keysOf(10)
    .map((k) => `Việc ${k}`)
    .join(", ")}, và 10 Việc khác`,
  "a board longer than its keys",
);
const inEnglish = (key: string, params?: Record<string, string | number>) => translate("en", key, params);
eq(readsLine(inEnglish, [], true), "The bot may have read files in the repo", "files only, in English");
eq(toolReadLine(inEnglish, { tool: "overview", outcome: "ok", count: 1 }), "The bot read: overview · done · 1 item", "a read in the log, in English");
eq(toolReadLine(vi, { tool: "overview", outcome: "ok", count: 46 }), "Bot đọc tổng quan · được · 46 mục", "a read in the log");
eq(toolReadLine(vi, { tool: "unknown", outcome: "invalid", count: 0 }), "Bot đọc công cụ khác · yêu cầu không hợp lệ", "a refused read");
eq(toolReadLine(vi, { tool: "overview", outcome: "new" }), "Bot đọc tổng quan · kết quả khác", "an outcome not known here");
for (const tool of [
  "board.list",
  "item.get",
  "item.history",
  "run.list",
  "run.get",
  "run.nodes",
  "task.list",
  "task.get",
  "workflow.list",
  "assignee.options",
  "audit.list",
  "check.results",
  "queue.get",
]) {
  const words = [readsLine(inEnglish, [{ tool, count: 2, keys: ["APP-1"] }]), toolReadLine(inEnglish, { tool, outcome: "ok", count: 2 })].join();
  if (/[À-ỹ]/.test(words)) throw new Error(`not English: ${words}`);
}
// `assign` (AC32 to AC35, AC37): ids a read gave, a card made from the page's own read, and what the model is told of it
const seenIds = [
  { kind: "item", id: "wi-1" },
  { kind: "agent", id: "dev" },
  { kind: "workflow_use", id: "wu-1" },
];
const proposal = { type: "assign", item: "wi-1", to: { kind: "agent", id: "dev", name: "made up" }, reason: "vì Vậy", shown: { title: "made up" }, cwd: "/x" };
const asked = { item: "wi-1", to: { kind: "agent" as const, id: "dev" }, reason: "vì Vậy" };
eq(askedAssign(proposal, seenIds), asked, "ids and the reason alone");
const why = (p: object) => (askedAssign(p, seenIds) as { text?: string }).text ?? null;
eq(
  [
    why({ ...proposal, item: "wi-2" }),
    why({ ...proposal, to: { kind: "agent", id: "qa" } }),
    why({ ...proposal, to: { kind: "team", id: "dev" } }),
    why({ ...proposal, item: "dev" }),
    why({ ...proposal, to: { kind: "use", id: "wu-1" } }),
    why({ ...proposal, to: { kind: "policy", id: "dev" } }),
    why({ ...proposal, to: null }),
  ],
  [...Array(4).fill("Bot nhắc tới một mục mà nó chưa đọc"), null, ...Array(2).fill("Bot đề xuất việc mà bot không được đề xuất")],
  "an id no read gave, and a target that is none",
);
const item = { id: "wi-1", key: "APP-1", title: "Sửa lỗi", status: "todo", rev: 3, assignee: null, repo: "/r/app" };
const detail = (more: object = {}, rest: object = {}) => ({ card: { item: { ...item, ...more } }, tasks: [{ id: "tk-1" }], cut: [], ...rest });
const idle = { going: 0, waiting: [], removed: [] };
const waiting = { going: 1, waiting: [{ task: "tk-1", askedAt: "x" }], removed: [] };
const dev = { role: "dev", state: "available" };
const reads = (d: unknown = detail(), places: unknown = idle, defs: object[] = [dev]) => ({
  detail: d,
  places,
  defs: { agents: defs },
  roles: [{ id: "dev", name: "Lập trình viên" }],
});
const made = (r: AssignRead = reads(), a: Parameters<typeof assignCard>[1] = asked) => assignCard(vi, a, r);
const ready = made() as AssignAction;
const shown = { status: "todo", rev: 3, title: "Sửa lỗi", assignee: null, assigneeKind: null, assigneeId: null, repo: "/r/app" };
eq(ready, { type: "assign", ...asked, key: "APP-1", toName: "Lập trình viên", waits: false, shown }, "the card is the page's read");
// the host ends the link on a missing key: all seven go, as null
eq(Object.keys((made(reads(detail({ assignee: undefined, repo: undefined }))) as AssignAction).shown), Object.keys(shown), "seven keys");
eq(
  assignArgs(ready),
  { id: "wi-1", assigneeTarget: { kind: "agent", id: "dev" }, card: { shown } },
  "what is sent holds ids and what was shown, no text of the bot's",
);
const refusal = (r: AssignRead) => (made(r) as { text?: string }).text ?? null;
eq(
  [
    refusal({ error: "mất kết nối" }),
    refusal(reads(null)),
    refusal(reads(detail({ assigneeTarget: { unreadable: true } }))),
    refusal(reads(detail({ assigneeTarget: { kind: "agent", id: "dev", state: "available" } }))),
    refusal(reads(detail(), idle, [])),
    refusal(reads(detail(), idle, [{ ...dev, state: "paused" }])),
  ],
  [
    "không đọc được Việc hoặc người nhận: {why}",
    "không đọc được Việc hoặc người nhận: {why}",
    "không đọc được người nhận hiện tại của {key}",
    "{key} đã giao cho {name} rồi",
    // a Role of the host with no definition is listed, and cannot be chosen
    "{name} không chọn được: {why}",
    "{name} không chọn được: {why}",
  ],
  "no card",
);
const team = { item: "wi-1", to: { kind: "team" as const, id: "tm-1" }, reason: "" };
const teamRead = { detail: detail(), places: idle, teams: { teams: [{ id: "tm-1", name: "Web", lead: "dev", states: {}, repos: [], members: [] }] } };
eq((made(teamRead, team) as AssignAction).toName, "Web", "a Đội by its name");
const queue = (places: unknown, d: unknown = detail()) => (made(reads(d, places)) as AssignAction).waits;
eq(
  [queue(waiting), queue(idle), queue(null), queue(idle, detail({}, { cut: ["tasks"] })), queue(waiting, detail({}, { cut: ["tasks"] }))],
  [true, false, null, null, true],
  "a waiting start",
);
const changeFrom = (more: Partial<typeof shown>) => assignChange(vi, { ...ready, shown: { ...shown, ...more } as AssignAction["shown"] });
const to = "sang Agent Lập trình viên (dev)";
eq(
  [changeFrom({}), changeFrom({ assignee: "An" } as never), changeFrom({ assignee: "Web", assigneeKind: "team", assigneeId: "tm-1" } as never)],
  [`Từ không có người nhận ${to}`, `Từ Người An ${to}`, `Từ Đội Web (tm-1) ${to}`],
  "the three shapes of from",
);
// at the click: any change of what was shown, a renamed target or one that went off, and a start that waits only now
const holds = (card: AssignAction, r: AssignRead) => stillTrue(card, r);
eq(holds(ready, reads()), true, "nothing changed");
eq(
  [{ title: "Khác" }, { status: "doing" }, { rev: 4 }, { assignee: "An" }, { repo: null }, { assignee: "x", assigneeTarget: { kind: "team", id: "tm-1" } }].map(
    (more) => holds(ready, reads(detail(more))),
  ),
  Array(6).fill(false),
  "one field changed",
);
eq(
  [
    holds(ready, reads(detail(), idle, [{ ...dev, state: "paused" }])),
    holds(ready, { ...reads(), roles: [{ id: "dev", name: "Tên mới" }] }),
    holds(ready, reads(detail(), waiting)),
    holds(ready, reads(detail(), null)),
    holds({ ...ready, waits: true }, reads(detail(), null)),
    holds({ ...ready, waits: null }, reads(detail(), waiting)),
  ],
  [false, false, false, false, true, true],
  "the target and the queue",
);
// a use of the whole department has words of the app in its name: a card made in one language holds at a click in the other
const use = { item: "wi-1", to: { kind: "use" as const, id: "wu-1" }, reason: "" };
const useRead = {
  detail: detail(),
  places: idle,
  uses: { uses: [{ id: "wu-1", workflow: "wf-ship", department: "dp-1", team: null, folders: [], repoId: null, fileName: null, workflowGone: false }] },
  departments: { departments: [{ id: "dp-1", name: "Web" }] },
  teams: { teams: [] },
  workflows: [{ id: "wf-ship", name: "Ship", stages: 1 }],
};
const [inVi, inEn] = [vi, (key: string, p?: Record<string, string | number>) => translate("en", key, p)].map(
  (t) => assignCard(t, use, useRead) as AssignAction,
);
if (inVi.toName === inEn.toName) throw new Error(`the name should differ by language: ${inVi.toName}`);
eq([holds(inVi, useRead), holds(inEn, useRead), holds({ ...inVi, toName: "Khác" }, useRead)], [true, true, false], "a name of either language");
// a read that does not come back does not hold the card
eq([await within(new Promise<string>(() => {}), 5, "late"), await within(Promise.resolve("read"), 5, "late")], ["late", "read"], "the limit");
const refusedBy = (code: string) => assignEnd(vi, { code, message: "lời của host" });
eq(refusedBy("changed"), "Đã cũ. Hỏi bot lại.", "changed");
eq(["invalid_args", "not_found", "forbidden", "host_too_old", "not_local"].map(refusedBy), Array(5).fill("Không giao được: lời của host"), "the host said no");
eq([refusedBy("internal"), refusedBy("no_host"), assignEnd(vi, "timeout"), assignEnd(vi, undefined)], [null, null, null, null], "not known");

// an answer: at most three proposals, a dismissed one folded, and a read only for ids that were given
const readLog: string[] = [];
const read = async (id: string, kind: string) => (readLog.push(`${id} ${kind}`), reads());
const answer = (actions: object[], more: object = {}) => ({ reply: "r", actions, seen: seenIds, ...more });
const cardsOf = (a: object, declined: BotAction[] = []) => assignCards(vi, a, [], read, () => declined);
const turnOf = async (a: object, declined: BotAction[] = []) => botTurn(a, { repos: [], workflows: [], assigned: await cardsOf(a, declined) });
const four = await turnOf(answer([proposal, proposal, { ...proposal, item: "wi-9" }, proposal], { unknown: 1 }));
eq(
  [four.actions!.length, four.refused!.map((r) => r.text)],
  [2, ["Bot nhắc tới một mục mà nó chưa đọc", "Bot đề xuất việc mà bot không được đề xuất"]],
  "three at most, and the kinds the app took out",
);
eq(readLog, ["wi-1 agent", "wi-1 agent"], "no read for an id that was not given");
const folded = await turnOf(answer([proposal]), [ready]);
eq([folded.actions, folded.refused], [[], [{ text: "bạn đã bỏ qua đề xuất giao {key} này", params: { key: "APP-1" } }]], "a dismissed one");
eq((await turnOf(answer([proposal]), [{ ...ready, to: { kind: "team", id: "dev" } }])).actions!.length, 1, "another target is another card");
eq((await cardsOf({ reply: "r", actions: [proposal] }))[0], { text: "Bot nhắc tới một mục mà nó chưa đọc" }, "nothing seen");
eq((await assignCards(vi, { reply: "r", actions: [proposal] }, seenIds, read, () => []))[0], ready, "seen in an earlier turn");

// one open card per Việc: a later one replaces it, in the same answer or a later one
const other = { ...ready, item: "wi-2" };
const chat: BotTurn[] = [
  { from: "bot", text: "a", actions: [ready, ready, other] },
  { from: "user", text: "b" },
  { from: "bot", text: "c", actions: [ready] },
];
eq(
  ["0:0", "0:1", "0:2", "2:0"].map((k) => replaced(chat, k)),
  [true, true, false, false],
  "the newest card of a Việc is the open one",
);
// the model is told ids and a fixed word: never the title, a name, the reason or the host's words
const told = (done: Record<string, string>) =>
  botConversation(chat, done)
    .map((t) => t.text)
    .join("");
const line = (what: string) => `\n[Proposed assign wi-1 to agent dev - ${what}]`;
eq(
  told({ "0:0": assignedWords(vi, "APP-1"), "0:1": "Không giao được: Sửa lỗi của Lập trình viên", "2:0": "dismissed by the user" }),
  `a${line("approved")}${line("not assigned")}\n[Proposed assign wi-2 to agent dev - waiting for the user]bc${line("dismissed by the user")}`,
  "ids and a fixed word",
);
eq(told({}).includes(line("replaced by a later proposal")), true, "a replaced one");
if (/Sửa lỗi|Lập trình|vì Vậy|APP-1/.test(told({ "0:0": "Assigned APP-1", "0:1": "Đã cũ. Hỏi bot lại." }))) throw new Error("a text went to the model");

console.log("bot.check: ok");
