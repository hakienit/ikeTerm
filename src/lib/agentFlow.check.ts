// Run: node --experimental-strip-types src/lib/agentFlow.check.ts
import { columnState, defaultRun, jobRunOf, listGroups, messageLinks, promptSource, sessionColumns, workflowColumns, workflowGraph } from "./agentFlow.ts";
import type { FlowLink, Tab, WorkflowAgent, WorkflowRun } from "@/types";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const agent = (phase: string, state: WorkflowAgent["state"], label = phase): WorkflowAgent => ({
  id: label,
  label,
  agentType: "t",
  phase,
  state,
  model: null,
  tokens: null,
  toolCalls: null,
  durationMs: null,
  lastTool: null,
  prompt: null,
  result: null,
});
const run: WorkflowRun = {
  id: "wf",
  name: "demo-run",
  status: "running",
  summary: "",
  phases: ["Plan", "Build", "Verify", "Retro"],
  agents: [agent("Plan", "done"), agent("Build", "done"), agent("Verify", "running", "qa"), agent("Verify", "done", "review")],
  updated: null,
};
const cols = workflowColumns(run);
eq(
  cols.map((c) => [c.title, c.state, c.cards.length]),
  [
    ["Plan", "done", 1],
    ["Build", "done", 1],
    ["Verify", "running", 2],
    ["Retro", "queued", 0],
  ],
  "workflow columns follow the script's phases",
);
eq(columnState([{ key: "a", kind: "agent", title: "", type: "", state: "failed" }]), "failed", "a failed card fails its column");

const digestRun = (id: string, calls: string[] = []) => ({
  id,
  prompt: id,
  started: "2026-11-25T10:00:00Z",
  last: "2026-11-25T10:01:00Z",
  outputTokens: 5,
  inputTokens: 9,
  tools: 2,
  agentCalls: calls,
});
const sub = (id: string, toolUseId: string | null, finished: boolean) => ({
  id,
  agentType: "Explore",
  description: id,
  background: false,
  finished,
  lastActivity: null,
  toolUseId,
});
const session = sessionColumns(
  [digestRun("first", ["toolu_1"]), digestRun("second")],
  [sub("found", "toolu_1", true), sub("nested", "toolu_9", false), sub("old", null, true)],
  [{ id: "b1", running: true, lastActivity: null, tail: "a\nwatching", description: "npm test" }],
  true,
);
eq(
  session.map((c) => c.cards.map((k) => `${k.kind}:${k.title}:${k.state}`)),
  [
    ["main:first:done", "subagent:found:done"],
    ["main:second:running", "subagent:nested:running", "task:npm test:running"],
  ],
  "a subagent sits under the prompt whose Agent call started it; unplaced running work goes last; finished unplaced work is left out",
);
eq(session[1].cards[2].last, "watching", "a command shows its last line");
eq(sessionColumns([], [], [], false), [], "no prompts and nothing running: no columns");
// a prompt that was only answered is chat, not flow: it gets no column
eq(
  sessionColumns([digestRun("just chat"), digestRun("with agent", ["toolu_1"]), digestRun("more chat")], [sub("found", "toolu_1", true)], [], false).map(
    (c) => c.title,
  ),
  ["with agent"],
  "only the prompt that started a subagent has a column",
);
eq(sessionColumns([digestRun("a"), digestRun("b")], [], [], true), [], "answered prompts only: no columns, the board says there is nothing to draw");

// Links between agents, read from the order Claude Code lists them: a retry after a failure, and a Fix → Verify loop.
const wa = (id: string, phase: string, state: WorkflowAgent["state"], agentType = id.replace(/\d/, "")) => ({ ...agent(phase, state, id), agentType });
const deliver: WorkflowRun = {
  ...run,
  phases: ["Plan", "Build", "Verify", "Fix"],
  agents: [
    wa("p1", "Plan", "done"),
    wa("b1", "Build", "failed"),
    wa("b2", "Build", "done"),
    wa("qa1", "Verify", "done"),
    wa("rv1", "Verify", "done"),
    wa("f1", "Fix", "done"),
    wa("qa2", "Verify", "running"),
    wa("rv2", "Verify", "running"),
  ],
};
const g = workflowGraph(deliver);
eq(
  g.edges.map((e) => `${e.from}>${e.to}:${e.kind}${e.live ? "*" : ""}`),
  ["p1>b1:next", "b1>b2:retry", "b2>qa1:next", "b2>rv1:next", "qa1>f1:next", "rv1>f1:next", "f1>qa2:loop*", "f1>rv2:loop*"],
  "a retried failure passes nothing on; the step after takes every result of the step before; going back is a loop",
);
eq([g.rounds.qa1, g.rounds.qa2, g.rounds.p1], [1, 2, undefined], "only a phase that ran twice has rounds");
eq(g.attempts.b2, 2, "the retry is the second attempt");

// Prompt sources and SendMessage links.
const tab = (id: string, title: string) => ({ id, title }) as Tab;
const link = (id: string, kind: FlowLink["kind"], to: string, at: number): FlowLink => ({
  id,
  kind,
  name: id,
  on: true,
  from: { tabId: kind === "a2a" ? "t2" : null, label: id, sub: "" },
  to: { tabId: to, label: to, sub: "" },
  events: [{ at, text: `${id} event`, status: "sent" }],
});
const t0 = Date.parse("2026-11-25T10:00:00Z");
const prompt = (monitor: boolean) => ({ ...digestRun("x"), started: "2026-11-25T10:00:00Z", monitor });
const ls = [link("CI", "ext", "t1", t0 - 60_000), link("review", "a2a", "t1", t0 - 5_000), link("Jira", "ext", "t3", t0 - 1_000)];
eq(promptSource(prompt(false), "t1", ls).kind, "you", "a typed prompt is yours");
eq(
  promptSource(prompt(true), "t1", ls),
  { kind: "a2a", text: "review · review event", linkId: "review" },
  "a monitor prompt comes from the latest event aimed at this tab",
);
const msgs = messageLinks(
  [tab("t1", "figeca"), tab("t2", "apam")],
  {},
  {
    t1: [
      {
        ...digestRun("a"),
        sent: [
          { to: "apam", text: "need a token" },
          { to: "a59fc6e9b453d37f5", text: "subagent" },
        ],
      },
    ],
  },
);
eq(
  msgs.map((l) => [l.from.label, l.to.label, l.events.length]),
  [["figeca", "apam", 1]],
  "a SendMessage to an open tab is a link; one to a subagent is not",
);
// the flow opens the running run, else the newest one (runs come newest first), else the prompts
const wr = (id: string, status: string) => ({ id, status }) as WorkflowRun;
eq(defaultRun([wr("new", "completed"), wr("old", "running")])?.id, "old", "a running run comes first");
eq(defaultRun([wr("new", "stopped"), wr("old", "completed")])?.id, "new", "no running run: the newest");
eq(defaultRun([]), null, "no run: prompts");
// a run of an ikeTerm job is named after the job's workflow and stage
const job = { id: "a1b2c3", workflow: { name: "Ticket → MR", stages: [{ name: "Build" }, { name: "Verify" }] } };
eq(jobRunOf("ike-a1b2c3-2", job), { workflow: "Ticket → MR", stage: "Verify", n: 2 }, "stage 2 of this job");
eq(jobRunOf("ike-ffffff-1", job), { workflow: "", stage: "", n: 1 }, "another job's run: only its number");
eq(jobRunOf("demo-run", job), null, "a repo's own run");
// the list: repos with something waiting for the user first, then working ones; inside a repo the board's column order, oldest first
const items = [
  { id: "a1", repo: "/r/a", col: "done", since: 1 },
  { id: "b1", repo: "/r/b", col: "run", since: 5 },
  { id: "a2", repo: "/r/a", col: "review", since: 2 },
  { id: "c1", repo: "/r/c", col: "you", since: 9 },
  { id: "b2", repo: "/r/b", col: "run", since: 3 },
  { id: "c2", repo: "/r/c", col: "done", since: 1 },
] as const;
eq(
  listGroups(
    [...items],
    (i) => i.repo,
    (i) => i.col,
    (i) => i.since,
  ).map((g) => [g.repo, g.items.map((i) => i.id)]),
  [
    ["/r/c", ["c1", "c2"]],
    ["/r/b", ["b2", "b1"]],
    ["/r/a", ["a2", "a1"]],
  ],
  "list groups and their order",
);
console.log("agentFlow ok");
