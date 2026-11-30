// Run: node --experimental-strip-types src/lib/taskBoard.check.ts
import { emptyAssign, type Assignment, type AssignStore } from "./assign.ts";
import type { Job, JobStatus } from "./jobs.ts";
import { boardOf, linkRecord, needing, placeOf, unlinked, type Session } from "./taskBoard.ts";
import type { Ticket } from "./tickets.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const NOW = 1_000_000_000_000;
const t = (key: string, repo: string | null = "/r/app"): Ticket => ({
  key,
  title: `title ${key}`,
  url: "u",
  state: "open",
  source: repo ? "github" : "jira",
  repo,
  labels: [],
});
const given = (ticket: string, over: Partial<Assignment> = {}): Assignment => ({
  key: `/r/app|${ticket}`,
  repo: "/r/app",
  ticket,
  at: NOW - 1000,
  how: "fill",
  ...over,
});
const store = (...a: Assignment[]): AssignStore => ({ ...emptyAssign(), assignments: a });
const job = (id: string, over: Partial<Job> = {}) => ({ id, closed: false, task: "Add CSV (TB-214)", cwd: "/w/a", ticket: "TB-214", ...over }) as Job;

// where a given ticket stands
const g = given("#1", { jobId: "j" });
eq(placeOf(g, job("j"), "running", undefined), { column: "doing", needsYou: false }, "a running job is being worked on");
eq(placeOf(g, job("j"), "gate", undefined), { column: "review", needsYou: true }, "a gate waits for the user");
eq(
  placeOf(g, job("j"), "failed", undefined),
  { column: "doing", needsYou: true, flag: "failed" },
  "a failed stage is work to fix, marked and waiting for the user",
);
eq(placeOf(g, job("j"), "complete", undefined), { column: "review", needsYou: true }, "a finished job waits to be closed");
eq(placeOf(g, job("j", { closed: true }), "closed", undefined), { column: "done", needsYou: false }, "a closed job is done");
eq(placeOf(g, job("j"), "ready", { cwd: "/w/a", waiting: true }), { column: "doing", needsYou: true }, "an agent that asked something needs the user");
eq(
  placeOf(given("#2", { cwd: "/w/b" }), null, null, { cwd: "/w/b", waiting: false }),
  { column: "doing", needsYou: false },
  "no job: an open tab is work in progress",
);
eq(
  placeOf(given("#2", { cwd: "/w/b" }), null, null, undefined),
  { column: "review", needsYou: true, flag: "unknown" },
  "no job and no tab: nobody knows it is done, the user looks",
);
eq(placeOf(given("#3"), null, null, undefined).column, "review", "given with nothing to follow: the user looks");

// a job started in one tab of the main checkout: only that tab says whether the user is needed
const inMain = (seq: number, waiting: boolean) => ({ cwd: "/r/app", seq, waiting });
const mainBoard = (tabs: { cwd: string; seq: number; waiting: boolean }[]) =>
  boardOf({
    tickets: [t("#5")],
    repoOf: () => "/r/app",
    assigns: store(given("#5", { jobId: "jm", cwd: "/r/app" })),
    jobs: [job("jm", { cwd: "/r/app", tabSeq: 2 })],
    statusOf: () => "running",
    tabs,
    now: NOW,
  })[0].needsYou;
eq(mainBoard([inMain(1, true), inMain(2, false)]), false, "another tab waiting in the same folder does not flag the job");
eq(mainBoard([inMain(1, false), inMain(2, true)]), true, "the job's own tab waiting flags it");

// the cards
const status = (j: Job): JobStatus => (j.id === "jg" ? "gate" : "running");
const cards = boardOf({
  tickets: [t("#1"), t("#2"), t("#3"), t("TB-9", null)],
  repoOf: (x) => x.repo ?? "/r/app",
  assigns: store(
    given("#2", { jobId: "jr" }),
    given("#3", { jobId: "jg" }),
    given("#99", { jobId: "jx", at: NOW - 5 * 86_400_000 }),
    given("#98", { at: NOW - 40 * 86_400_000 }),
  ),
  jobs: [job("jr"), job("jg"), job("jx", { closed: true, task: "Old thing (#99)" })],
  statusOf: status,
  tabs: [],
  now: NOW,
});
eq(
  cards.map((c) => [c.ticket.key, c.column]),
  [
    ["#1", "todo"],
    ["#2", "doing"],
    ["#3", "review"],
    ["TB-9", "todo"],
    ["#99", "done"],
  ],
  "listed tickets by their stand; a ticket the tracker dropped is kept when it was given within 30 days; an older one is not",
);
const kept = cards.find((c) => c.ticket.key === "#99")!;
eq([kept.fromRecord, kept.ticket.title], [true, "Old thing"], "a kept card takes its title from the job's task");
eq(
  needing(cards).map((c) => c.ticket.key),
  ["#3"],
  "the filter keeps what waits for the user",
);
eq(boardOf({ tickets: [t("#1")], repoOf: () => "/r/app", assigns: store(), jobs: [], statusOf: status, tabs: [], now: NOW, repo: "/r/other" }), [], "one repo");

// sessions no ticket is linked to
const s = (key: string, cwd: string): Session => ({ key, title: key, cwd, repo: "/r/app", kind: "tab", waiting: false });
const sessions = [s("a", "/w/a"), s("b", "/w/b"), s("c", "/w/c"), s("d", "/w/d")];
eq(
  unlinked(sessions, store(given("#2", { cwd: "/w/b" })), [job("j1", { cwd: "/w/a", ticket: "TB-1" }), job("j2", { cwd: "/w/c", ticket: "" })]).map(
    (x) => x.key,
  ),
  ["c", "d"],
  "a session is linked by an assignment or a job with a ticket in its folder",
);
eq(
  linkRecord("/r/app", "#7", "/w/z", 5),
  { key: "/r/app|#7", repo: "/r/app", ticket: "#7", at: 5, how: "fill", cwd: "/w/z" },
  "the link is an assignment in the session's folder",
);
console.log("taskBoard ok");
