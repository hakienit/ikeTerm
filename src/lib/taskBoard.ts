// The board of tasks: each ticket in a column by where its giving to an agent stands in ikeTerm (not by the tracker's own
// columns, so it works with every tracker), and the sessions that no ticket is linked to. Pure code: src/lib/taskBoard.check.ts
// runs it under node.
import type { Assignment, AssignStore } from "./assign.ts";
import { assignedTo, jiraProject } from "./assign.ts";
import { jobInTab, type Job, type JobStatus } from "./jobs.ts";
import { assignKey, type Ticket } from "./tickets.ts";

export type Column = "todo" | "doing" | "review" | "done";
export const COLUMNS: Column[] = ["todo", "doing", "review", "done"];

export type Card = {
  ticket: Ticket;
  repo: string;
  given: Assignment | null;
  job: Job | null;
  column: Column;
  /** Something waits for the user: a gate, a failure, a job to close, an agent that asked. */
  needsYou: boolean;
  /** "failed": a stage failed, the work goes on. "unknown": given without a job and its tab is gone, so nobody knows it is done. */
  flag?: Flag;
  /** A ticket that is no longer in the tracker's list, kept because it was given. */
  fromRecord: boolean;
};

/** What the board knows of a tab that runs in a worktree. */
export type TabState = { cwd: string; seq?: number; waiting: boolean };

export type Flag = "failed" | "unknown";

/** The column and the need of a ticket that was given, from its job (or, without a job, its tab). */
export function placeOf(
  given: Assignment,
  job: Job | null,
  status: JobStatus | null,
  tab: TabState | undefined,
): { column: Column; needsYou: boolean; flag?: Flag } {
  if (job) {
    if (job.closed || status === "closed") return { column: "done", needsYou: false };
    if (status === "failed") return { column: "doing", needsYou: true, flag: "failed" };
    if (status === "gate") return { column: "review", needsYou: true };
    if (status === "complete") return { column: "review", needsYou: true };
    return { column: "doing", needsYou: tab?.waiting ?? false };
  }
  if (given.cwd && tab) return { column: "doing", needsYou: tab.waiting };
  return { column: "review", needsYou: true, flag: "unknown" };
}

const RECORD_DAYS = 30;

/**
 * The cards of the board: every listed ticket, and every ticket given in the last 30 days that the list no longer holds (the
 * tracker closed it), each in its column. `statusOf` is how far a job has got; `repoOf` the repo of a ticket.
 */
export function boardOf(p: {
  tickets: Ticket[];
  repoOf: (t: Ticket) => string;
  assigns: AssignStore;
  jobs: Job[];
  statusOf: (job: Job) => JobStatus;
  tabs: TabState[];
  now: number;
  /** Only these repos (empty: all). */
  repo?: string;
}): Card[] {
  const tabAt = (cwd: string | undefined, job: Job | null) =>
    job ? p.tabs.find((t) => jobInTab(job, t)) : cwd ? p.tabs.find((t) => t.cwd === cwd) : undefined;
  const card = (ticket: Ticket, repo: string, fromRecord: boolean): Card => {
    const given = assignedTo(p.assigns, assignKey(repo, ticket.key)) ?? null;
    const job = given?.jobId ? (p.jobs.find((j) => j.id === given.jobId) ?? null) : null;
    const place = given
      ? placeOf(given, job, job ? p.statusOf(job) : null, tabAt(given.cwd ?? undefined, job))
      : { column: "todo" as Column, needsYou: false };
    return { ticket, repo, given, job, column: place.column, needsYou: place.needsYou, ...(place.flag && { flag: place.flag }), fromRecord };
  };
  const cards = p.tickets.map((t) => card(t, p.repoOf(t), false));
  const listed = new Set(cards.map((c) => assignKey(c.repo, c.ticket.key)));
  for (const a of p.assigns.assignments) {
    if (listed.has(a.key) || p.now - a.at > RECORD_DAYS * 86_400_000) continue;
    const job = a.jobId ? p.jobs.find((j) => j.id === a.jobId) : undefined;
    const ticket: Ticket = {
      key: a.ticket,
      title: (job?.task ?? a.ticket)
        .split("\n")[0]
        .replace(/\s*\(.*?\)\s*$/, "")
        .slice(0, 120),
      url: "",
      state: "",
      source: jiraProject(a.ticket) ? "jira" : "github",
      repo: jiraProject(a.ticket) ? null : a.repo,
      labels: [],
    };
    cards.push(card(ticket, a.repo, true));
  }
  return p.repo ? cards.filter((c) => c.repo === p.repo) : cards;
}

export type Session = { key: string; title: string; cwd: string; repo: string | null; kind: "tab" | "background"; waiting: boolean };

/**
 * The sessions no ticket is linked to: a session is linked when an assignment runs in its folder, or a job with a ticket
 * runs there. Sessions in the main checkout of a repo have no folder of their own to link by, so they stay unlinked.
 */
export function unlinked(sessions: Session[], assigns: AssignStore, jobs: Job[]): Session[] {
  const linkedCwds = new Set([...assigns.assignments.map((a) => a.cwd), ...jobs.filter((j) => j.ticket).map((j) => j.cwd)].filter((c): c is string => !!c));
  return sessions.filter((s) => !linkedCwds.has(s.cwd));
}

/** The assignment that links a session to a ticket: it runs in the session's folder, so the board finds it there. */
export const linkRecord = (repo: string, ticket: string, cwd: string, at: number): Assignment => ({
  key: assignKey(repo, ticket),
  repo,
  ticket,
  at,
  how: "fill",
  cwd,
});

/** The Needs-you filter keeps the cards that wait for the user. */
export const needing = (cards: Card[]): Card[] => cards.filter((c) => c.needsYou);
