// The in-app bot (Phase 7, B1; docs/p7-bot-spec.md): what it is sent, and what of its answer the page shows. Pure, so bot.check.ts runs it.

/** A proposal as the bot gave it, before it is checked. */
export type BotProposal = { type?: unknown; title?: unknown; prompt?: unknown; workflow?: unknown; task?: unknown; ticket?: unknown; cwd?: unknown };
/** A proposal the page checked: a card. */
export type BotAction =
  { type: "task"; title: string; prompt: string; cwd: string } | { type: "run"; workflow: string; task: string; ticket: string; cwd: string };
export type BotTurn = { from: "user" | "bot"; text: string; actions?: BotAction[]; refused?: string[] };
/** What the bot is shown of the host. Ids, names, states: never a prompt, a trace or what an agent said. */
export type BotSnapshot = {
  repos: string[];
  workflows: { id: string; name: string; description?: string }[];
  runs: { id: string; workflow: string; name: string; state: string; ticket?: string; progress?: string; stages?: string }[];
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

/** The input of one message: the snapshot, as much of the conversation as fits `HISTORY_BYTES` (newest kept), the new message. */
export function botInput(snapshot: BotSnapshot, history: BotTurn[], message: string): string {
  const lines: string[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const line = `${history[i].from === "user" ? "User" : "Bot"}: ${history[i].text}`;
    used += bytes(line) + 1;
    if (used > HISTORY_BYTES) break;
    lines.unshift(line);
  }
  return `Snapshot: ${JSON.stringify(snapshot)}\n\nConversation:\n${lines.join("\n") || "(none)"}\n\nNew message: ${message}`;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** One proposal checked against what the page knows: a card, or why it is not one. */
export function checkProposal(p: BotProposal, ctx: { repos: string[]; workflows: string[] }): BotAction | string {
  const cwd = text(p.cwd);
  if (!ctx.repos.includes(cwd)) return `the folder ${cwd || "(none)"} is not an opened repo`;
  if (p.type === "task") {
    const [title, prompt] = [text(p.title), text(p.prompt)];
    if (!title || bytes(title) > TITLE_MAX) return "a task needs a title of at most 200 bytes";
    if (!prompt || bytes(prompt) > PROMPT_MAX) return "a task needs a prompt of at most 128 KiB";
    return { type: "task", title, prompt, cwd };
  }
  if (p.type === "run") {
    const [workflow, task, ticket] = [text(p.workflow), text(p.task), text(p.ticket)];
    if (!ctx.workflows.includes(workflow)) return `there is no workflow ${workflow || "(none)"}`;
    if (!task || bytes(task) > RUN_TASK_MAX) return "a run needs a task of at most 16 KiB";
    if (bytes(ticket) > TITLE_MAX) return "a ticket is at most 200 bytes";
    return { type: "run", workflow, task, ticket, cwd };
  }
  return "a proposal is a task or a run";
}

/** The bot's answer as a turn: its words, the proposals that passed (at most 3), and why the others did not. Anything that is not the
 * expected object is shown as plain text, with no card. */
export function botTurn(answer: unknown, ctx: { repos: string[]; workflows: string[] }): BotTurn {
  const a = answer as { reply?: unknown; actions?: unknown } | null;
  if (!a || typeof a !== "object" || typeof a.reply !== "string") return { from: "bot", text: typeof answer === "string" ? answer : JSON.stringify(answer) };
  const actions: BotAction[] = [];
  const refused: string[] = [];
  for (const p of Array.isArray(a.actions) ? (a.actions as BotProposal[]).slice(0, MAX_ACTIONS) : []) {
    const c = checkProposal(p ?? {}, ctx);
    if (typeof c === "string") refused.push(c);
    else actions.push(c);
  }
  return { from: "bot", text: a.reply, actions, refused };
}
