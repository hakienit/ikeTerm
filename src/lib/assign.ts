// Giving tickets to agents: what was given (so a ticket is not given twice by accident), the workflow last chosen for each
// repo, and how many automatic assignments are still running. Pure code: src/lib/assign.check.ts runs it under node.
import type { Job } from "./jobs.ts";

/** The workflow a ticket is run with: one of ikeTerm's (by id), one of the repo's (by name), or the repo's lead as plain text. */
export type WorkflowChoice = { source: "iketerm" | "repo"; id: string } | { source: "lead" };
/** How the prompt reaches the agent: typed for the user to read, sent at once, or not given (an empty tab). */
export type GiveHow = "fill" | "send" | "empty";

export type Assignment = {
  key: string;
  repo: string;
  ticket: string;
  at: number;
  how: GiveHow;
  jobId?: string;
  /** The worktree the tab runs in. */ cwd?: string;
  auto?: boolean;
};
export type AssignStore = {
  version: 1;
  assignments: Assignment[];
  /** The workflow last chosen for each repo: the dialog opens on it. */
  lastWorkflow: Record<string, WorkflowChoice>;
  /** The repo last given a Jira ticket of each project (`TB` of `TB-214`): Jira tickets belong to no repo. */
  jiraRepo: Record<string, string>;
  /** The column the user dropped a card in, by `repo|ticket`. */
  placed?: Record<string, string>;
  /** The tracker status of a ticket when it was last read, to see a change into an automatic column. */
  seenState?: Record<string, string>;
  /** Tickets given from Linear, by key: `IKE-77` looks like a Jira key, and this says which tracker it is in. */
  ticketSource?: Record<string, string>;
  /** The user lets ikeTerm set a ticket's status on the tracker (Settings › Integrations). Off until turned on. */
  statusWrites?: boolean;
};
export const emptyAssign = (): AssignStore => ({ version: 1, assignments: [], lastWorkflow: {}, jiraRepo: {} });

/** A saved file with the right shape, else null. */
export function parseAssign(text: string | null): AssignStore | null {
  try {
    const v = JSON.parse(text ?? "") as Partial<AssignStore>;
    return v.version === 1 &&
      Array.isArray(v.assignments) &&
      v.lastWorkflow &&
      typeof v.lastWorkflow === "object" &&
      v.jiraRepo &&
      typeof v.jiraRepo === "object"
      ? (v as AssignStore)
      : null;
  } catch {
    return null;
  }
}

export const assignedTo = (store: AssignStore, key: string): Assignment | undefined => store.assignments.find((a) => a.key === key);

/** The Jira project of a ticket key: `TB` of `TB-214`. */
export const jiraProject = (ticket: string): string | null => /^([A-Z][A-Z0-9_]*)-\d+$/.exec(ticket)?.[1] ?? null;

/** A record of one assignment, replacing an earlier one of the same ticket. The workflow and repo choices are remembered. */
export function record(store: AssignStore, a: Assignment, choice: WorkflowChoice | null): AssignStore {
  const project = jiraProject(a.ticket);
  return {
    ...store,
    assignments: [...store.assignments.filter((x) => x.key !== a.key), a].slice(-500),
    lastWorkflow: choice ? { ...store.lastWorkflow, [a.repo]: choice } : store.lastWorkflow,
    jiraRepo: project ? { ...store.jiraRepo, [project]: a.repo } : store.jiraRepo,
  };
}

/**
 * Automatic assignments still running: one with a job counts while the job is open, one without while a tab runs in its
 * worktree, and one just recorded, whose worktree is not made yet, for two minutes.
 */
export const IN_FLIGHT_MS = 120_000;
export function runningAuto(store: AssignStore, jobs: Job[], openCwds: Set<string>, now = Date.now()): number {
  return store.assignments.filter(
    (a) => a.auto && (a.jobId ? jobs.some((j) => j.id === a.jobId && !j.closed) : a.cwd ? openCwds.has(a.cwd) : now - a.at < IN_FLIGHT_MS),
  ).length;
}

/** The card in a column, by the user's drop. */
export const place = (store: AssignStore, key: string, columnId: string): AssignStore => ({ ...store, placed: { ...store.placed, [key]: columnId } });
