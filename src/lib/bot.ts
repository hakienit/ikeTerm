// The in-app bot (Phase 7, B1; docs/p7-bot-spec.md, docs/v6-bot-tools-spec.md): what of the conversation goes with a message, and what of its
// answer the page shows. Pure, so bot.check.ts runs it.
import { fillDefs } from "./agentDefs.ts";
import { kindWord, pickerOptions } from "./assignee.ts";
import type { Tr } from "./automaticStop.ts";
import { fillPlaces } from "./places.ts";
import { fillDepartments, fillTeams, repoChoices } from "./teams.ts";
import { translate } from "./translate.ts";
import { asHostError, type ItemDetailOk } from "./viec.ts";
import { fillUses } from "./workflowUses.ts";
import type { WorkflowSummary } from "./workflows.ts";
import { basename } from "./worktrees.ts";

/** A proposal as the bot gave it, before it is checked. */
export type BotProposal = {
  type?: unknown;
  title?: unknown;
  prompt?: unknown;
  workflow?: unknown;
  task?: unknown;
  ticket?: unknown;
  cwd?: unknown;
  item?: unknown;
  to?: unknown;
  reason?: unknown;
};
/** A card that makes work: a Task, or a run of a workflow. */
export type BotWork =
  { type: "task"; title: string; prompt: string; cwd: string } | { type: "run"; workflow: string; task: string; ticket: string; cwd: string };
/** Whom a Việc may be given to. */
export type Target = { kind: "agent" | "team" | "use"; id: string };
/** The Việc as the page read it and the card shows it: the host writes only while it still reads so. Every key is sent, `null` too. */
export type Shown = {
  status: string;
  rev: number;
  title: string;
  assignee: string | null;
  assigneeKind: string | null;
  assigneeId: string | null;
  repo: string | null;
};
/** `item`, `to` and `reason` are the bot's; `key`, `toName`, `waits` (`null`: the queue could not be read) and `shown` are the page's read. */
export type AssignAction = {
  type: "assign";
  item: string;
  to: Target;
  reason: string;
  key: string;
  toName: string;
  waits: boolean | null;
  shown: Shown;
};
/** A proposal the page checked: a card. */
export type BotAction = BotWork | AssignAction;
/** Why a proposal is no card: a Vietnamese text of `en.ts`, and what fills it. */
export type Refusal = { text: string; params?: Record<string, string> };
/** One read the bot made for an answer: the tool, how many records, and the keys of the Việc among them. */
export type BotRead = { tool: string; count: number; keys: string[] };
/** A record that the reads of an answer returned. */
export type BotSeen = { kind: string; id: string };
/** `id`: the message an answer is for. It keeps two answers of the same words apart, so that a mark stored for one is not taken for the other. */
export type BotTurn = {
  from: "user" | "bot";
  text: string;
  id?: string;
  actions?: BotAction[];
  refused?: Refusal[];
  reads?: BotRead[];
  seen?: BotSeen[];
  files?: boolean;
};
/** Whether the bot can read this machine's host. `old`: the host has no read tools. `unread`: the values its filter hides could not be read. */
export type HostState = "ok" | "old" | "no_host" | "unread";

/** The conversation sent with a message: at most this many turns and bytes, the oldest go first. */
export const HISTORY_TURNS = 40;
export const HISTORY_BYTES = 32 * 1024;
/** The repos the app takes of those sent: the first ones. */
export const REPOS_SEEN = 64;
export const TITLE_MAX = 200;
export const PROMPT_MAX = 128 * 1024;
export const RUN_TASK_MAX = 16 * 1024;
const MAX_ACTIONS = 3;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** At most `max` characters, cut at a space: never inside a word, nor inside a character of two code units. */
const short = (s: string, max: number) => (s.length <= max ? s : s.slice(0, Math.max(0, s.lastIndexOf(" ", max))));

const words = (a: BotWork) => (a.type === "task" ? `task "${a.title}"` : `run of ${a.workflow}: ${a.task}`);

/** What the bot is told of a proposal it made: the card's gist and what became of it (`done` is the card's outcome, empty while it waits). */
const proposalLine = (a: BotWork, outcome?: string) =>
  `\n[Proposed ${short(a.type === "task" ? `${words(a)} in ${a.cwd}` : words(a), 280)} - ${outcome ?? "waiting for the user"}]`;

/** A proposal in a few words, as the host says it on the phone. */
export const gist = (a: BotWork) => short(words(a), 150);

/** One open card for a Việc: a later `assign` of the same one replaces an earlier one. */
export function replaced(turns: BotTurn[], key: string): boolean {
  const [i, j] = key.split(":").map(Number);
  const a = turns[i]?.actions?.[j];
  if (a?.type !== "assign") return false;
  return turns.some((t, k) => k >= i && (t.actions ?? []).some((b, l) => (k > i || l > j) && b.type === "assign" && b.item === a.item));
}

/** How an approved `assign` ends: the card says it, and the line to the model reads "approved" by it. */
export const assignedWords = (tr: Tr, key: string) => tr("Đã giao {key}", { key });

/**
 * What the bot is told of an `assign`: ids and a fixed word. Never the title, the names, the reason or the host's words, which the card's
 * outcome can hold.
 */
function assignLine(a: AssignAction, outcome: string | undefined, later: boolean) {
  // stored in the language it was made in, which may not be today's
  const given = (done: string) => (["vi", "en"] as const).some((l) => assignedWords((k, p) => translate(l, k, p), a.key) === done);
  const what =
    outcome === undefined
      ? later
        ? "replaced by a later proposal"
        : "waiting for the user"
      : outcome === "dismissed by the user" || outcome === "the result is unknown"
        ? outcome
        : given(outcome)
          ? "approved"
          : "not assigned";
  return `\n[Proposed assign ${a.item} to ${a.to.kind} ${a.to.id} - ${what}]`;
}

/** How a Task or run a proposal made stands: `null` while it goes on, else how it ended. `state` is the Task's `observed` or the run's `state`. */
export function ended(state: string | undefined): "ok" | "failed" | "cancelled" | null {
  if (state === "succeeded" || state === "done") return "ok";
  return state === "failed" || state === "cancelled" ? state : null;
}

/** The conversation as it goes with a message, oldest first: whole turns, the newest kept, `HISTORY_BYTES` counted as JSON. A bot turn
 * carries its proposals and their outcome (`done`, by "turn:proposal"), so "yes, do it" is understood and a decided proposal is not made
 * again. */
export function botConversation(history: BotTurn[], done: Record<string, string> = {}): { from: BotTurn["from"]; text: string }[] {
  const out: { from: BotTurn["from"]; text: string }[] = [];
  let used = 1;
  for (let i = history.length - 1; i >= 0 && out.length < HISTORY_TURNS; i--) {
    const t = history[i];
    const said = (a: BotAction, j: number) =>
      a.type === "assign" ? assignLine(a, done[`${i}:${j}`], replaced(history, `${i}:${j}`)) : proposalLine(a, done[`${i}:${j}`]);
    const turn = { from: t.from, text: t.text + (t.actions ?? []).map(said).join("") };
    used += bytes(JSON.stringify(turn)) + 1;
    if (used > HISTORY_BYTES) break;
    out.unshift(turn);
  }
  return out;
}

/** Whether the host's workflows are read for this answer: it proposes a run, and the host is one the bot reads. */
export function readsWorkflows(answer: unknown): boolean {
  const a = answer as { host?: unknown; actions?: unknown } | null;
  return a?.host === "ok" && Array.isArray(a.actions) && (a.actions as (BotProposal | null)[]).some((p) => p?.type === "run");
}

/** The words of each read tool, in the line under an answer and in the timeline's. */
const TOOL_WORDS = new Map([
  ["overview", "tổng quan"],
  ["board.list", "bảng Việc"],
  ["item.get", "Việc"],
  ["item.history", "lịch sử Việc"],
  ["run.list", "lần chạy quy trình"],
  ["run.get", "chi tiết lần chạy quy trình"],
  ["run.nodes", "các bước của lần chạy quy trình"],
  ["task.list", "Lượt giao"],
  ["task.get", "chi tiết Lượt giao"],
  ["workflow.list", "quy trình"],
  ["assignee.options", "người nhận"],
  ["audit.list", "quyết định"],
  ["check.results", "kết quả kiểm tra"],
  ["queue.get", "hàng chờ chỗ chạy"],
]);
/** The tools whose words in the line under an answer say how many. */
const COUNTED = new Map([
  ["run.list", "{count} lần chạy quy trình"],
  ["task.list", "{count} Lượt giao"],
  ["workflow.list", "{count} quy trình"],
  ["assignee.options", "{count} người nhận"],
  ["audit.list", "{count} quyết định"],
  // a check may have no result yet, and the queue also holds what was taken off it: the number is of neither results nor waits
  ["check.results", "kết quả kiểm tra ({count} kiểm tra)"],
  ["queue.get", "hàng chờ chỗ chạy ({count} mục đang chờ hoặc không chạy)"],
]);
/** Lists the host gives whole: two reads of one are the same records. */
const WHOLE = new Set(["workflow.list", "assignee.options", "queue.get"]);

/** The line under an answer: from the names of the tools, the keys and the numbers the app returned, never from the reply. */
export function readsLine(tr: Tr, reads: BotRead[] = [], files = false): string | null {
  const keys = new Set<string>();
  const counts = new Map<string, number>();
  let overview = false;
  let unnamed = 0;
  for (const r of reads) {
    if (r.tool === "overview") {
      overview = true;
      continue;
    }
    for (const k of r.keys) keys.add(k);
    // one Việc is said by its key alone
    if (r.tool === "item.get" && r.keys.length) continue;
    // a list of Việc can be longer than the keys that come with it
    if (r.tool === "board.list" && r.keys.length) unnamed = Math.max(unnamed, r.count - r.keys.length);
    const words = r.tool === "item.get" ? "{count} mục" : (COUNTED.get(r.tool) ?? TOOL_WORDS.get(r.tool) ?? "{count} mục");
    const before = counts.get(words) ?? 0;
    counts.set(words, WHOLE.has(r.tool) ? Math.max(before, r.count) : before + r.count);
  }
  // the larger of the two, not their sum: the same Việc may be in both
  const more = Math.max(unnamed, keys.size - 10);
  // the board is said before the Việc on it
  const board = counts.delete("bảng Việc");
  const what = [
    ...(overview ? [tr("tổng quan")] : []),
    ...(board ? [tr("bảng Việc")] : []),
    ...[...keys].slice(0, 10).map((key) => tr("Việc {key}", { key })),
    ...(more > 0 ? [tr("và {count} Việc khác", { count: more })] : []),
    ...[...counts].map(([words, count]) => tr(words, { count })),
  ];
  if (!what.length) return files ? tr("Bot có thể đã đọc tệp trong repo") : null;
  const line = tr("Bot đã đọc: {what}", { what: what.join(", ") });
  return files ? `${line} · ${tr("có thể đã đọc tệp trong repo")}` : line;
}

const OUTCOMES: Record<string, string> = {
  ok: "được",
  not_found: "không tìm thấy",
  invalid: "yêu cầu không hợp lệ",
  limit: "quá giới hạn",
  unread: "chưa đọc được",
  unavailable: "không đọc được",
};

/** The timeline's words for one read of the bot (`agent.tool_read`): what, how it went, and how many when it gave any. */
export function toolReadLine(tr: Tr, data: Record<string, unknown>): string {
  const what = tr(TOOL_WORDS.get(String(data.tool)) ?? "công cụ khác");
  return [
    tr("Bot đọc {what}", { what }),
    tr(OUTCOMES[String(data.outcome)] ?? "kết quả khác"),
    ...(data.outcome === "ok" ? [tr("{count} mục", { count: Number(data.count) || 0 })] : []),
  ].join(" · ");
}

/** What the chat says of the host, null when the bot reads it. */
function noteOf(tr: Tr, state: string | null): string | null {
  if (state === "old")
    return `${tr("Host này chưa có công cụ đọc cho bot. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")} ${tr("Cho tới khi đó, tin nhắn, câu trả lời và đề xuất trên host này không qua bộ lọc bí mật.")}`;
  if (state === "no_host") return tr("Host chưa sẵn sàng. Thử lại sau.");
  if (state === "unread") return tr("Host chưa đọc được các giá trị cần che nên bot chưa trả lời. Thử lại sau.");
  return null;
}

/** The note, unless the message just ended with the same sentence: it is said once. */
export function hostNote(tr: Tr, state: string | null, error: string | null = null): string | null {
  const note = noteOf(tr, state);
  return note === error ? null : note;
}

/** The repos the bot sees, by folder name. */
export const reposLine = (tr: Tr, repos: string[]) =>
  repos.length ? tr("Bot thấy: {repos}", { repos: repos.slice(0, REPOS_SEEN).map(basename).join(", ") }) : tr("Bot chưa thấy repo nào.");

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const NOT_ALLOWED: Refusal = { text: "Bot đề xuất việc mà bot không được đề xuất" };
const UNSEEN: Refusal = { text: "Bot nhắc tới một mục mà nó chưa đọc" };
/** The kind a read gives a target's id under. */
const SEEN_KIND = { agent: "agent", team: "team", use: "workflow_use" } as const;

/** An `assign` of the bot's as the page takes it up, or why not: it names only ids that a read gave. */
export function askedAssign(p: BotProposal, seen: BotSeen[]): Pick<AssignAction, "item" | "to" | "reason"> | Refusal {
  const to = p.to as { kind?: unknown; id?: unknown } | null | undefined;
  const [item, kind, id] = [text(p.item), text(to?.kind), text(to?.id)];
  if (kind !== "agent" && kind !== "team" && kind !== "use") return NOT_ALLOWED;
  const given = (k: string, v: string) => seen.some((s) => s.kind === k && s.id === v);
  if (!given("item", item) || !given(SEEN_KIND[kind], id)) return UNSEEN;
  return { item, to: { kind, id }, reason: text(p.reason) };
}

/** What the page read of the host for one `assign`: the answers as they came, or why a read failed. `places` is `null`: the queue did. */
export type AssignRead =
  | { error: string }
  | {
      detail: unknown;
      places: unknown;
      defs?: unknown;
      roles?: unknown;
      teams?: unknown;
      uses?: unknown;
      departments?: unknown;
      workflows?: unknown;
    };

/** The longest a card waits for the host's reads: a slow host holds back neither the reply nor a click. */
export const READ_LIMIT_MS = 10_000;
/** What `read` gives, or `late` once `ms` have gone by. */
export async function within<T>(read: Promise<T>, ms: number, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<T>((done) => (timer = setTimeout(() => done(late), ms)));
  try {
    return await Promise.race([read, slow]);
  } finally {
    clearTimeout(timer);
  }
}

/** The card of an `assign`, made from the host's read and nothing else of the bot's than the ids and the reason; or why there is none. */
export function assignCard(tr: Tr, asked: Pick<AssignAction, "item" | "to" | "reason">, read: AssignRead): AssignAction | Refusal {
  const unread = (why: string): Refusal => ({ text: "không đọc được Việc hoặc người nhận: {why}", params: { why } });
  if ("error" in read) return unread(read.error);
  const d = read.detail as ItemDetailOk | null | undefined;
  const i = d?.card?.item;
  if (!d || !i) return unread(tr("Host này không có bảng Việc."));
  const now = i.assigneeTarget;
  if (now?.unreadable) return { text: "không đọc được người nhận hiện tại của {key}", params: { key: i.key } };
  const shown: Shown = {
    status: i.status,
    rev: i.rev,
    title: i.title,
    assignee: i.assignee ?? null,
    assigneeKind: now?.kind ?? null,
    assigneeId: now?.id ?? null,
    repo: i.repo ?? null,
  };
  const { to } = asked;
  if (shown.assigneeKind === to.kind && shown.assigneeId === to.id)
    return { text: "{key} đã giao cho {name} rồi", params: { key: i.key, name: shown.assignee ?? to.id } };
  const hostRoles = Array.isArray(read.roles) ? read.roles : null;
  const teams = fillTeams(read.teams).teams;
  const uses = fillUses(read.uses).uses;
  const workflows = Array.isArray(read.workflows) ? (read.workflows as WorkflowSummary[]).filter((w) => !!w && typeof w.id === "string") : null;
  const lists = { workflows, departments: fillDepartments(read.departments).departments, teams, repos: repoChoices([], uses) };
  const target = pickerOptions({ defs: fillDefs(read.defs).agents, hostRoles, teams, uses, lists }, tr)[to.kind].find((o) => o.id === to.id);
  if (!target) return { text: "người nhận không còn trên host" };
  if (!target.enabled) return { text: "{name} không chọn được: {why}", params: { name: target.label, why: target.sub ?? "" } };
  // a start waits for this Việc when one of its Lượt giao stands in the queue; a list that was cut cannot say that none does
  const queued = read.places === null ? null : fillPlaces(read.places).waiting.some((w) => (d.tasks ?? []).some((t) => t.id === w.task));
  const waits = queued === false && d.cut?.includes("tasks") ? null : queued;
  return { type: "assign", item: asked.item, to: { kind: to.kind, id: to.id }, reason: asked.reason, key: i.key, toName: target.label, waits, shown };
}

/**
 * The cards of the `assign` proposals of an answer, by their place in it. `read` is asked only for one whose ids a read gave; `declined`,
 * once the reads are in: the same Việc and target as a card the owner dismissed is one line.
 */
export async function assignCards(
  tr: Tr,
  answer: unknown,
  earlier: BotSeen[],
  read: (item: string, kind: Target["kind"]) => Promise<AssignRead>,
  declined: () => BotAction[],
): Promise<(AssignAction | Refusal | undefined)[]> {
  const a = answer as { actions?: unknown; seen?: unknown } | null;
  const seen = [...earlier, ...(items(a?.seen) as BotSeen[])];
  const proposals = Array.isArray(a?.actions) ? (a.actions as (BotProposal | null)[]).slice(0, MAX_ACTIONS) : [];
  const cards = await Promise.all(
    proposals.map(async (p) => {
      if (p?.type !== "assign") return undefined;
      const asked = askedAssign(p, seen);
      return "text" in asked ? asked : assignCard(tr, asked, await read(asked.item, asked.to.kind));
    }),
  );
  const dismissed = declined().filter((c) => c.type === "assign");
  return cards.map((c) =>
    c && "item" in c && dismissed.some((x) => x.item === c.item && x.to.kind === c.to.kind && x.to.id === c.to.id)
      ? { text: "bạn đã bỏ qua đề xuất giao {key} này", params: { key: c.key } }
      : c,
  );
}

/** From whom to whom. The "from" has three shapes: nobody, a name typed by hand with no id, and a target with its kind and id. */
export function assignChange(tr: Tr, { shown, to, toName }: AssignAction): string {
  const from = shown.assigneeKind
    ? `${kindWord(shown.assigneeKind as Target["kind"], tr)} ${shown.assignee ?? shown.assigneeId} (${shown.assigneeId})`
    : shown.assignee
      ? `${kindWord("person", tr)} ${shown.assignee}`
      : tr("không có người nhận");
  return tr("Từ {from} sang {to}", { from, to: `${kindWord(to.kind, tr)} ${toName} (${to.id})` });
}

/** What is sent for an approved `assign`: the ids and what the owner was shown, no text of the bot's. */
export const assignArgs = (c: AssignAction) => ({ id: c.item, assigneeTarget: { kind: c.to.kind, id: c.to.id }, card: { shown: c.shown } });

/** Whether the card still says what is true at the click: nothing shown has changed, and no start waits that did not before. */
export function stillTrue(c: AssignAction, read: AssignRead): boolean {
  // a name can hold words of the app ("cả phòng ban"), kept in the language of the day the card was made
  return (["vi", "en"] as const).some((l) => {
    const now = assignCard((k, p) => translate(l, k, p), c, read);
    return "shown" in now && JSON.stringify(now.shown) === JSON.stringify(c.shown) && now.toName === c.toName && !(c.waits === false && now.waits !== false);
  });
}

/** The words a card ends with when the host refused the write; `null`: it is not known whether the write was made. */
export function assignEnd(tr: Tr, error: unknown): string | null {
  const { code, message } = asHostError(error);
  if (code === "changed") return tr("Đã cũ. Hỏi bot lại.");
  const refused = ["invalid_args", "not_found", "forbidden", "host_too_old", "not_local"].includes(code);
  return refused ? tr("Không giao được: {why}", { why: message }) : null;
}

/** One proposal checked against what the page knows: a card, or why it is not one. */
export function checkProposal(p: BotProposal, ctx: { repos: string[]; workflows: string[] }): BotWork | Refusal {
  if (p.type !== "task" && p.type !== "run") return NOT_ALLOWED;
  const cwd = text(p.cwd);
  if (!ctx.repos.includes(cwd)) return { text: "thư mục {path} không phải repo bạn đã mở", params: { path: cwd || "?" } };
  if (p.type === "task") {
    const [title, prompt] = [text(p.title), text(p.prompt)];
    if (!title || bytes(title) > TITLE_MAX) return { text: "task cần tiêu đề tối đa 200 byte" };
    if (!prompt || bytes(prompt) > PROMPT_MAX) return { text: "task cần prompt tối đa 128 KiB" };
    return { type: "task", title, prompt, cwd };
  }
  const [workflow, task, ticket] = [text(p.workflow), text(p.task), text(p.ticket)];
  if (!ctx.workflows.includes(workflow)) return { text: "không có quy trình {id}", params: { id: workflow || "?" } };
  if (!task || bytes(task) > RUN_TASK_MAX) return { text: "lần chạy cần việc tối đa 16 KiB" };
  if (bytes(ticket) > TITLE_MAX) return { text: "ticket tối đa 200 byte" };
  return { type: "run", workflow, task, ticket, cwd };
}

const items = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);

/** The bot's answer as a turn: its words, the proposals that passed (at most 3), why the others did not, and what it read. Anything that is
 * not the expected object is shown as plain text, with no card. */
export function botTurn(answer: unknown, ctx: { repos: string[]; workflows: string[] | null; assigned?: (AssignAction | Refusal | undefined)[] }): BotTurn {
  const a = answer as {
    reply?: unknown;
    actions?: unknown;
    dropped?: unknown;
    unknown?: unknown;
    reads?: unknown;
    seen?: unknown;
    files?: unknown;
  } | null;
  if (!a || typeof a !== "object" || typeof a.reply !== "string") return { from: "bot", text: typeof answer === "string" ? answer : JSON.stringify(answer) };
  const actions: BotAction[] = [];
  const refused: Refusal[] = [];
  for (const [n, p] of (Array.isArray(a.actions) ? (a.actions as BotProposal[]).slice(0, MAX_ACTIONS) : []).entries()) {
    if (p?.type === "assign") {
      const c = ctx.assigned?.[n] ?? NOT_ALLOWED;
      if ("text" in c) refused.push(c);
      else actions.push(c);
      continue;
    }
    // without the list a run cannot be checked: that is what is said, not that the workflow is missing
    if (ctx.workflows === null && p?.type === "run") {
      refused.push({ text: "không đọc được danh sách quy trình, nên không đề xuất chạy quy trình được" });
      continue;
    }
    const c = checkProposal(p ?? {}, { repos: ctx.repos, workflows: ctx.workflows ?? [] });
    if ("text" in c) refused.push(c);
    else actions.push(c);
  }
  // proposals the app took out before the page saw them: of a kind not allowed here, and those whose text its filter changed
  for (let i = Math.min(Number(a.unknown) || 0, MAX_ACTIONS); i > 0; i--) refused.push(NOT_ALLOWED);
  for (let i = Math.min(Number(a.dropped) || 0, MAX_ACTIONS); i > 0; i--) refused.push({ text: "nội dung đề xuất đã bị bộ lọc thay đổi" });
  return {
    from: "bot",
    text: a.reply,
    actions,
    refused,
    reads: items(a.reads).map((r) => ({ tool: String(r.tool), count: Number(r.count) || 0, keys: Array.isArray(r.keys) ? r.keys.map(String) : [] })),
    seen: items(a.seen).map((r) => ({ kind: String(r.kind), id: String(r.id) })),
    files: a.files === true,
  };
}
