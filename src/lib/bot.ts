// The in-app bot (Phase 7, B1; docs/p7-bot-spec.md): what it is sent, and what of its answer the page shows. Pure, so bot.check.ts runs it.

/** A proposal as the bot gave it, before it is checked. */
export type BotProposal = { type?: unknown; title?: unknown; prompt?: unknown; workflow?: unknown; task?: unknown; ticket?: unknown; cwd?: unknown };
/** A proposal the page checked: a card. */
export type BotAction =
  { type: "task"; title: string; prompt: string; cwd: string } | { type: "run"; workflow: string; task: string; ticket: string; cwd: string };
/** Why a proposal is no card: a Vietnamese text of `en.ts`, and what fills it. */
export type Refusal = { text: string; params?: Record<string, string> };
export type BotTurn = { from: "user" | "bot"; text: string; actions?: BotAction[]; refused?: Refusal[] };
/** What the bot is shown of the host. Ids, names, states: never a prompt, a trace or what an agent said. */
export type BotSnapshot = {
  repos: string[];
  workflows: { id: string; name: string; description?: string }[];
  runs: { id: string; workflow: string; name: string; state: string; ticket?: string; progress?: string }[];
  tasks: { id: string; title: string; state: string }[];
  gates: { id: string; kind: string; task: string }[];
};

/** The bytes of the conversation sent with a message: the oldest turns go first. */
export const HISTORY_BYTES = 32 * 1024;
export const TITLE_MAX = 200;
export const PROMPT_MAX = 128 * 1024;
export const RUN_TASK_MAX = 16 * 1024;
const MAX_ACTIONS = 3;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** What the bot is told of a proposal it made: the card's gist and what became of it (`done` is the card's outcome, empty while it waits). */
const proposalLine = (a: BotAction, outcome?: string) =>
  `\n[Proposed ${a.type === "task" ? `${gist(a)} in ${a.cwd}` : gist(a)}`.slice(0, 300) + ` - ${outcome ?? "waiting for the user"}]`;

/** A proposal in a few words, as the host says it on the phone. */
export const gist = (a: BotAction) => (a.type === "task" ? `task "${a.title}"` : `run of ${a.workflow}: ${a.task}`).slice(0, 150);

/** How a Task or run a proposal made stands: `null` while it goes on, else how it ended. `state` is the Task's `observed` or the run's `state`. */
export function ended(state: string | undefined): "ok" | "failed" | "cancelled" | null {
  if (state === "succeeded" || state === "done") return "ok";
  return state === "failed" || state === "cancelled" ? state : null;
}

/** The input of one message: the snapshot, as much of the conversation as fits `HISTORY_BYTES` (newest kept), the new message. A bot turn
 * carries its proposals and their outcome (`done`, by "turn:proposal"), so "yes, do it" is understood and a decided proposal is not made again. */
export function botInput(snapshot: BotSnapshot, history: BotTurn[], message: string, done: Record<string, string> = {}): string {
  const lines: string[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const t = history[i];
    const line = `${t.from === "user" ? "User" : "Bot"}: ${t.text}${(t.actions ?? []).map((a, j) => proposalLine(a, done[`${i}:${j}`])).join("")}`;
    used += bytes(line) + 1;
    if (used > HISTORY_BYTES) break;
    lines.unshift(line);
  }
  return `Snapshot: ${JSON.stringify(snapshot)}\n\nConversation:\n${lines.join("\n") || "(none)"}\n\nNew message: ${message}`;
}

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

/** The bot's answer as a turn: its words, the proposals that passed (at most 3), and why the others did not. Anything that is not the
 * expected object is shown as plain text, with no card. */
export function botTurn(answer: unknown, ctx: { repos: string[]; workflows: string[] }): BotTurn {
  const a = answer as { reply?: unknown; actions?: unknown } | null;
  if (!a || typeof a !== "object" || typeof a.reply !== "string") return { from: "bot", text: typeof answer === "string" ? answer : JSON.stringify(answer) };
  const actions: BotAction[] = [];
  const refused: Refusal[] = [];
  for (const p of Array.isArray(a.actions) ? (a.actions as BotProposal[]).slice(0, MAX_ACTIONS) : []) {
    const c = checkProposal(p ?? {}, ctx);
    if ("text" in c) refused.push(c);
    else actions.push(c);
  }
  return { from: "bot", text: a.reply, actions, refused };
}
