// The trace of a job, from ticket to merge request to live test and close, and the failure rate over closed jobs.
// Pure code, no Tauri: src/lib/trace.check.ts runs it under node.
import type { Job, JobStage } from "./jobs.ts";
import type { JobSkill } from "./skillPrompt.ts";

type Say = (key: string, params?: Record<string, string | number>) => string;

/** What a stage's result may report about the work. Every value is cleaned before use: it is model output. */
export type TraceValues = { branch?: string; commit?: string; mr?: string; liveTest?: "pass" | "fail"; report?: string };

/** `by: "tay"`: the user said so (or the Claude tab told them), no lookup. */
export type TicketCheck = { key: string; state: string; done: boolean; url?: string; by?: "tay" };
export type MrCheck = { n: string; state: "open" | "merged" | "closed"; ci: "success" | "failure" | "pending" | "none"; review?: string; url?: string };
/** What the last lookup of a job found, and when. `error` is the reason a lookup failed. */
export type Checks = { at: number; ticket?: TicketCheck; mr?: MrCheck | null; error?: string };

/** Why a job counts as failed. Several may apply to one job; it is still one failed job. */
export type IncidentKind = "stage-failed" | "rejected" | "live-failed" | "reopened";
export type Incident = { kind: IncidentKind; at: number; stage?: string; run?: string };

/** The fields a job carries for its trace and its failure count. All optional: a job saved before them still loads. */
export type JobTrace = {
  /** The branch the job works on, when known at the start. */
  branch?: string;
  closedAt?: number;
  incidents?: Incident[];
  /** The user's hand marks. */
  marks?: { liveTest?: "pass" | "fail"; /** A merge request number the user pasted: it outranks the ones stages report. */ mr?: string };
  /** What the stages reported, kept so the trace survives Claude Code pruning its run records. */
  values?: TraceValues;
  checks?: Checks;
  /** When the ticket was last seen done: a ticket that is open again after this is a reopened one. */
  ticketDoneAt?: number;
  /** Skills the user confirmed came out of this job. */
  skills?: JobSkill[];
  /** The Jira status the user closes tickets to. */
  doneStatus?: string;
};

const JIRA_KEY = /\b[A-Z][A-Z0-9_]+-\d+\b/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

/** A branch name that cannot be taken for an option and holds no `..`. */
export const validBranch = (s: unknown): s is string =>
  typeof s === "string" && REF.test(s) && !s.includes("..") && !s.includes("//") && !s.endsWith("/") && !s.endsWith(".lock");

/** The number of a merge request or issue: `!482`, `#12`, `482`, or a URL that ends in /merge_requests/482, /pull/482, /issues/12. */
export function numberOf(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  const m = /^[!#]?(\d{1,9})$/.exec(t) ?? /\/(?:merge_requests|pull|issues)\/(\d{1,9})(?:[/?#].*)?$/.exec(t);
  return m ? m[1] : null;
}

/** An http or https URL, else null. Only these become links. */
export function safeUrl(s: unknown): string | null {
  if (typeof s !== "string") return null;
  try {
    const u = new URL(s.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** The values of a stage result's `trace`, those that pass the checks. Anything else is dropped. */
export function cleanTrace(raw: unknown): TraceValues {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: TraceValues = {};
  if (validBranch(r.branch)) out.branch = r.branch;
  if (typeof r.commit === "string" && /^[0-9a-f]{7,40}$/.test(r.commit)) out.commit = r.commit;
  const mr = numberOf(r.mr);
  if (mr) out.mr = mr;
  if (r.liveTest === "pass" || r.liveTest === "fail") out.liveTest = r.liveTest;
  if (typeof r.report === "string" && r.report.trim()) out.report = r.report.trim().slice(0, 300);
  return out;
}

const resultTrace = (s: JobStage) => cleanTrace((s.result as { trace?: unknown } | undefined)?.trace);

/** The values reported so far, a later stage overriding an earlier one, over what the job already kept. */
export function reported(job: Job, stages: JobStage[]): TraceValues {
  const seen = stages.reduce<TraceValues>((acc, s) => ({ ...acc, ...resultTrace(s) }), job.values ?? {});
  return job.marks?.mr ? { ...seen, mr: job.marks.mr } : seen;
}

/** The ticket reference of what the user typed: a Jira key, or an issue number (`#12`, or an issues URL). */
export function ticketRef(text: string): { kind: "jira"; key: string } | { kind: "number"; n: string } | null {
  const key = JIRA_KEY.exec(text)?.[0];
  if (key) return { kind: "jira", key };
  const n = /^#?(\d{1,9})$/.exec(text.trim())?.[1] ?? /\/issues\/(\d{1,9})(?:[/?#].*)?$/.exec(text.trim())?.[1];
  return n ? { kind: "number", n } : null;
}

/**
 * What the job should record after looking at its stages: new trace values and new incidents (a stage run that failed or
 * left blocking findings, once per run). Null when there is nothing new, so applying it twice changes nothing.
 */
export function observe(job: Job, stages: JobStage[], now: number): Partial<Job> | null {
  const values = reported(job, stages);
  const changed = JSON.stringify(values) !== JSON.stringify(job.values ?? {});
  const seen = new Set((job.incidents ?? []).map((i) => i.run).filter(Boolean));
  // A run that was stopped has no result: it is not a failure of the work. A FAILED result, or blocking findings left, is.
  const fresh: Incident[] = stages
    .filter((s) => (s.state === "defects" || (s.state === "failed" && s.result != null)) && s.runId && !seen.has(s.runId))
    .map((s) => ({ kind: "stage-failed" as const, at: now, stage: s.id, run: s.runId! }));
  // A live test a stage reported as failed counts like one the user marked.
  if (values.liveTest === "fail" && !(job.incidents ?? []).some((i) => i.kind === "live-failed")) fresh.push({ kind: "live-failed", at: now });
  if (!changed && fresh.length === 0) return null;
  return { ...(changed ? { values } : {}), ...(fresh.length ? { incidents: [...(job.incidents ?? []), ...fresh] } : {}) };
}

export const addIncident = (job: Job, kind: IncidentKind, at: number, stage?: string): Partial<Job> => ({
  incidents: [...(job.incidents ?? []), { kind, at, ...(stage ? { stage } : {}) }],
});

export type LinkKey = "ticket" | "branch" | "mr" | "merge" | "live" | "close";
export type LinkState = "ok" | "bad" | "wait" | "none";
/** Where a link's fact came from: the stage's result, ikeTerm's own lookup, or the user's hand. */
export type LinkSource = "result" | "monitor" | "tay" | null;
export type Link = { key: LinkKey; label: string; state: LinkState; text: string; url?: string; source: LinkSource };

const CI: Record<MrCheck["ci"], string> = { success: "CI xanh", failure: "CI đỏ", pending: "CI đang chạy", none: "" };

/** The six links of a job's trace, each with what is known and where it came from. */
export function traceOf(job: Job, stages: JobStage[], say: Say): Link[] {
  const v = reported(job, stages);
  const c = job.checks;
  const live = job.marks?.liveTest ?? v.liveTest;
  const links: Link[] = [];

  const t = c?.ticket;
  links.push(
    job.ticket
      ? {
          key: "ticket",
          label: say("Ticket"),
          state: "ok",
          text: t ? `${job.ticket} · ${t.state}` : job.ticket,
          url: t?.url,
          source: t && t.by !== "tay" ? "monitor" : "tay",
        }
      : { key: "ticket", label: say("Ticket"), state: "none", text: say("chưa có ticket"), source: null },
  );

  const branch = v.branch ?? job.branch;
  links.push(
    branch
      ? {
          key: "branch",
          label: say("Nhánh, commit"),
          state: "ok",
          text: `${branch}${v.commit ? ` · ${v.commit.slice(0, 7)}` : ""}`,
          source: v.branch || v.commit ? "result" : "tay",
        }
      : { key: "branch", label: say("Nhánh, commit"), state: "none", text: say("chưa biết nhánh"), source: null },
  );

  // A lookup of another merge request than the one the user pasted does not count.
  const mr = c?.mr && (!job.marks?.mr || c.mr.n === job.marks.mr) ? c.mr : undefined;
  const mrNumber = mr?.n ?? v.mr;
  if (mr)
    links.push({
      key: "mr",
      label: say("Merge request"),
      state: mr.state === "closed" || mr.ci === "failure" ? "bad" : "ok",
      text: [
        `!${mr.n}`,
        mr.state === "open" ? say("mở") : mr.state === "merged" ? say("đã merge") : say("đã đóng không merge"),
        CI[mr.ci] && say(CI[mr.ci]),
        mr.review,
      ]
        .filter(Boolean)
        .join(" · "),
      url: mr.url,
      source: "monitor",
    });
  else if (mrNumber) links.push({ key: "mr", label: say("Merge request"), state: "ok", text: `!${mrNumber}`, source: job.marks?.mr ? "tay" : "result" });
  else links.push({ key: "mr", label: say("Merge request"), state: "none", text: say("chưa thấy MR"), source: null });

  links.push(
    mr?.state === "merged"
      ? { key: "merge", label: say("Merge"), state: "ok", text: say("đã merge"), source: "monitor" }
      : mr?.state === "open"
        ? { key: "merge", label: say("Merge"), state: "wait", text: say("chưa merge"), source: "monitor" }
        : { key: "merge", label: say("Merge"), state: "none", text: say("chưa biết"), source: null },
  );

  links.push(
    live === "pass"
      ? {
          key: "live",
          label: say("Test live"),
          state: "ok",
          text: say("đạt"),
          url: safeUrl(v.report) ?? undefined,
          source: job.marks?.liveTest ? "tay" : "result",
        }
      : live === "fail"
        ? {
            key: "live",
            label: say("Test live"),
            state: "bad",
            text: say("không đạt"),
            url: safeUrl(v.report) ?? undefined,
            source: job.marks?.liveTest ? "tay" : "result",
          }
        : { key: "live", label: say("Test live"), state: "none", text: say("chưa có kết quả"), source: null },
  );

  links.push(
    job.closed || t?.done
      ? {
          key: "close",
          label: say("Đóng ticket"),
          state: "ok",
          text: job.closed ? say("job đã đóng") : say("ticket đã đóng"),
          source: job.closed ? "tay" : "monitor",
        }
      : live === "fail"
        ? { key: "close", label: say("Đóng ticket"), state: "none", text: say("chưa: test live đang lỗi"), source: null }
        : { key: "close", label: say("Đóng ticket"), state: "none", text: say("chưa đóng"), source: null },
  );
  return links;
}

/** A closed job whose ticket the last lookup found open again, and the user has not recorded it yet. */
export const looksReopened = (job: Job): boolean => job.closed && !!job.ticketDoneAt && job.checks?.ticket?.done === false && !hasReopened(job);
/** Whether the user already recorded this job's ticket as reopened. */
export const hasReopened = (job: Job): boolean => (job.incidents ?? []).some((i) => i.kind === "reopened");

/** The state of the trace at a glance: the number of links in trouble. */
export const troubles = (links: Link[]): number => links.filter((l) => l.state === "bad").length;

/** Most serious first: the cause a failed job is listed under. */
export const CAUSES: IncidentKind[] = ["reopened", "live-failed", "stage-failed", "rejected"];
export const causeOf = (job: Job): IncidentKind | null => CAUSES.find((k) => (job.incidents ?? []).some((i) => i.kind === k)) ?? null;

/** A job closed before `closedAt` was kept counts at its creation. */
const closedOn = (j: Job) => (j.closed ? (j.closedAt ?? j.createdAt) : null);
const lastIncident = (j: Job) => Math.max(0, ...(j.incidents ?? []).map((i) => i.at));

export const MIN_SAMPLE = 100;
export const TARGET = 0.01;
const DAY = 86_400_000;

export type Quality = {
  closed: number;
  failed: number;
  /** Failed jobs over closed jobs; null with no closed job. */
  rate: number | null;
  /** Failed jobs not closed yet: shown apart, not part of the rate. */
  openFailed: number;
  reopened: number;
  /** Enough closed jobs for a rate under the target to mean something. */
  enough: boolean;
  byCause: Record<IncidentKind, number>;
  byRepo: { repo: string; closed: number; failed: number }[];
  recent: { job: Job; cause: IncidentKind }[];
};

/** The failure rate of the jobs closed in the last `days` days, in one repo or in all. */
export function quality(jobs: Job[], now: number, days: number, repo?: string): Quality {
  const from = now - days * DAY;
  const mine = jobs.filter((j) => !repo || j.repo === repo);
  const closed = mine.filter((j) => (closedOn(j) ?? 0) >= from && closedOn(j) !== null);
  const failedClosed = closed.filter((j) => causeOf(j));
  const openFailed = mine.filter((j) => !j.closed && causeOf(j) && lastIncident(j) >= from);
  const byCause: Quality["byCause"] = { reopened: 0, "live-failed": 0, "stage-failed": 0, rejected: 0 };
  for (const j of failedClosed) byCause[causeOf(j)!] += 1;
  const repos = [...new Set(closed.map((j) => j.repo))];
  return {
    closed: closed.length,
    failed: failedClosed.length,
    rate: closed.length ? failedClosed.length / closed.length : null,
    openFailed: openFailed.length,
    reopened: closed.filter((j) => (j.incidents ?? []).some((i) => i.kind === "reopened")).length,
    enough: closed.length >= MIN_SAMPLE,
    byCause,
    byRepo: repos.map((r) => ({ repo: r, closed: closed.filter((j) => j.repo === r).length, failed: failedClosed.filter((j) => j.repo === r).length })),
    recent: [...failedClosed, ...openFailed]
      .sort((a, b) => lastIncident(b) - lastIncident(a))
      .slice(0, 10)
      .map((j) => ({ job: j, cause: causeOf(j)! })),
  };
}
