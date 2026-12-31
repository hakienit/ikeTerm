// The in-app bot (Phase 7, B1; docs/p7-bot-spec.md, docs/v6-bot-tools-spec.md): what of the conversation goes with a message, and what of its
// answer the page shows. Pure, so bot.check.ts runs it.
import type { Tr } from "./automaticStop.ts";
import { basename } from "./worktrees.ts";

/** A proposal as the bot gave it, before it is checked. */
export type BotProposal = { type?: unknown; title?: unknown; prompt?: unknown; workflow?: unknown; task?: unknown; ticket?: unknown; cwd?: unknown };
/** A proposal the page checked: a card. */
export type BotAction =
  { type: "task"; title: string; prompt: string; cwd: string } | { type: "run"; workflow: string; task: string; ticket: string; cwd: string };
/** Why a proposal is no card: a Vietnamese text of `en.ts`, and what fills it. */
export type Refusal = { text: string; params?: Record<string, string> };
/** One read the bot made for an answer: the tool, how many records, and the keys of the Việc among them. */
export type BotRead = { tool: string; count: number; keys: string[] };
/** A record that the reads of an answer returned. */
export type BotSeen = { kind: string; id: string };
export type BotTurn = { from: "user" | "bot"; text: string; actions?: BotAction[]; refused?: Refusal[]; reads?: BotRead[]; seen?: BotSeen[]; files?: boolean };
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

const words = (a: BotAction) => (a.type === "task" ? `task "${a.title}"` : `run of ${a.workflow}: ${a.task}`);

/** What the bot is told of a proposal it made: the card's gist and what became of it (`done` is the card's outcome, empty while it waits). */
const proposalLine = (a: BotAction, outcome?: string) =>
  `\n[Proposed ${short(a.type === "task" ? `${words(a)} in ${a.cwd}` : words(a), 280)} - ${outcome ?? "waiting for the user"}]`;

/** A proposal in a few words, as the host says it on the phone. */
export const gist = (a: BotAction) => short(words(a), 150);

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
    const turn = { from: t.from, text: t.text + (t.actions ?? []).map((a, j) => proposalLine(a, done[`${i}:${j}`])).join("") };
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

/** One proposal checked against what the page knows: a card, or why it is not one. */
export function checkProposal(p: BotProposal, ctx: { repos: string[]; workflows: string[] }): BotAction | Refusal {
  const cwd = text(p.cwd);
  if (!ctx.repos.includes(cwd)) return { text: "thư mục {path} không phải repo bạn đã mở", params: { path: cwd || "?" } };
  if (p.type === "task") {
    const [title, prompt] = [text(p.title), text(p.prompt)];
    if (!title || bytes(title) > TITLE_MAX) return { text: "task cần tiêu đề tối đa 200 byte" };
    if (!prompt || bytes(prompt) > PROMPT_MAX) return { text: "task cần prompt tối đa 128 KiB" };
    return { type: "task", title, prompt, cwd };
  }
  if (p.type === "run") {
    const [workflow, task, ticket] = [text(p.workflow), text(p.task), text(p.ticket)];
    if (!ctx.workflows.includes(workflow)) return { text: "không có quy trình {id}", params: { id: workflow || "?" } };
    if (!task || bytes(task) > RUN_TASK_MAX) return { text: "lần chạy cần việc tối đa 16 KiB" };
    if (bytes(ticket) > TITLE_MAX) return { text: "ticket tối đa 200 byte" };
    return { type: "run", workflow, task, ticket, cwd };
  }
  return { text: "đề xuất chỉ là task hoặc lần chạy" };
}

const items = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);

/** The bot's answer as a turn: its words, the proposals that passed (at most 3), why the others did not, and what it read. Anything that is
 * not the expected object is shown as plain text, with no card. */
export function botTurn(answer: unknown, ctx: { repos: string[]; workflows: string[] | null }): BotTurn {
  const a = answer as { reply?: unknown; actions?: unknown; dropped?: unknown; reads?: unknown; seen?: unknown; files?: unknown } | null;
  if (!a || typeof a !== "object" || typeof a.reply !== "string") return { from: "bot", text: typeof answer === "string" ? answer : JSON.stringify(answer) };
  const actions: BotAction[] = [];
  const refused: Refusal[] = [];
  for (const p of Array.isArray(a.actions) ? (a.actions as BotProposal[]).slice(0, MAX_ACTIONS) : []) {
    // without the list a run cannot be checked: that is what is said, not that the workflow is missing
    if (ctx.workflows === null && p?.type === "run") {
      refused.push({ text: "không đọc được danh sách quy trình, nên không đề xuất chạy quy trình được" });
      continue;
    }
    const c = checkProposal(p ?? {}, { repos: ctx.repos, workflows: ctx.workflows ?? [] });
    if ("text" in c) refused.push(c);
    else actions.push(c);
  }
  // proposals the app took out before the page saw them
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
