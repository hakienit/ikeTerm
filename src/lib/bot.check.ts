// Run: node --experimental-strip-types src/lib/bot.check.ts
import { botInput, botTurn, checkProposal, HISTORY_BYTES, type BotSnapshot } from "./bot.ts";

function eq(a: unknown, b: unknown, what: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

const snap: BotSnapshot = { repos: ["/r/app"], workflows: [{ id: "wf-ship", name: "Ship" }], runs: [], tasks: [], gates: [] };
const ctx = { repos: ["/r/app"], workflows: ["wf-ship"] };

// the input: the snapshot, the conversation, the message; the oldest turns go when it is too long
const input = botInput(
  snap,
  [
    { from: "user", text: "hi" },
    { from: "bot", text: "hello" },
  ],
  "what runs?",
);
eq(input.startsWith(`Snapshot: ${JSON.stringify(snap)}`), true, "snapshot first");
eq(input.includes("User: hi\nBot: hello"), true, "conversation");
eq(input.endsWith("New message: what runs?"), true, "message last");
eq(botInput(snap, [], "x").includes("(none)"), true, "no conversation");
const long = Array.from({ length: 10 }, (_, i) => ({ from: "user" as const, text: `${i}`.repeat(HISTORY_BYTES / 4) }));
const cut = botInput(snap, long, "x");
eq(cut.includes("User: 9") && !cut.includes("User: 0"), true, "the newest turns are kept");

// proposals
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
eq(typeof checkProposal({ type: "task", title: "a", prompt: "b", cwd: "/etc" }, ctx), "string", "a folder that is no opened repo");
eq(typeof checkProposal({ type: "run", workflow: "wf-none", task: "t", cwd: "/r/app" }, ctx), "string", "a workflow that is not there");
eq(typeof checkProposal({ type: "task", title: "x".repeat(201), prompt: "b", cwd: "/r/app" }, ctx), "string", "a long title");
eq(typeof checkProposal({ type: "run", workflow: "wf-ship", task: "x".repeat(16 * 1024 + 1), cwd: "/r/app" }, ctx), "string", "a long run task");
eq(typeof checkProposal({ type: "shell", cwd: "/r/app" }, ctx), "string", "another kind");
eq(typeof checkProposal({ type: "task", title: 5, prompt: {}, cwd: "/r/app" }, ctx), "string", "not text");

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

console.log("bot.check: ok");
