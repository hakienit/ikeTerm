// Run: node --experimental-strip-types src/lib/bot.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { botInput, botTurn, checkProposal, ended, gist, HISTORY_BYTES, type BotSnapshot } from "./bot.ts";
import { DEFAULT_RUN_SETTINGS, settingsArgs } from "./workflows.ts";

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

// a bot turn carries its proposals and what became of them: "yes, do it" is understood, and a decided one is not made again
const withCard = botInput(
  snap,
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
  "yes",
  { "1:0": "Đã chạy r1" },
);
eq(
  withCard.includes('Bot: ok\n[Proposed run of wf-ship: ship - Đã chạy r1]\n[Proposed task "Fix" in /r/app - waiting for the user]'),
  true,
  "proposals and outcomes in the conversation",
);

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

console.log("bot.check: ok");
