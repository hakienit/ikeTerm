import { useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { jobStages, type Job, type RunLike } from "@/lib/jobs";
import { toast } from "@/lib/toast";
import { fromSnapshots, mrRequest, parseMr, parseTicket, remoteHost, ticketRequest, type Env, type Exec } from "@/lib/tracker";
import { reported, ticketRef, type Checks } from "@/lib/trace";
import type { JobChange } from "@/lib/useJobs";
import type { JiraConfig, Monitor, Snapshot } from "@/lib/monitor";
import type { Worktree } from "@/types";

const exec =
  (cwd: string): Exec =>
  (r) =>
    invoke("monitor_exec", { cwd, argv: r.argv, stdin: r.stdin ?? null, secret: r.secret ?? null, timeoutSecs: 30 });
const STALE_MS = 5 * 60_000;
const THROTTLE_MS = 30_000;
const WATCH_CLOSED_MS = 7 * 86_400_000;

type Deps = {
  jobs: Job[];
  patch: (id: string, change: JobChange) => Promise<void>;
  jobRuns: RunLike[];
  jira: JiraConfig | null;
  worktrees: Record<string, Worktree[]>;
  /** The Monitors of the app: a run of one of a repo's issue, review or ci monitors is the cue to look again. */
  monitors: Monitor[];
  lastRun: Record<string, number>;
  /** What each Monitor saw on its last run: the fallback when a lookup cannot be made. */
  snapshots: Record<string, Snapshot>;
};

/** The hosts of repos already asked, so `git remote` runs once per repo. */
const hosts = new Map<string, Env["host"]>();

/** What the lookups of a repo can use: the Jira site, and GitHub or GitLab from the repo's `origin`. */
export async function envOf(repo: string, jira: JiraConfig | null): Promise<Env> {
  if (!hosts.has(repo)) {
    const r = await exec(repo)({ argv: ["git", "remote", "get-url", "origin"] });
    hosts.set(repo, r.code === 0 ? remoteHost(r.stdout) : null);
  }
  return { jira, host: hosts.get(repo) ?? null };
}
export { exec as execIn };

/**
 * Looks at the ticket and the merge request of each job that is not long closed, with the tools Settings › Integrations
 * already holds. It looks when the job first shows, when the user asks, and when a Monitor of the job's repo has just run:
 * there is no timer of its own. A lookup that fails keeps what was known and records the reason.
 */
export function useJobTrace({ jobs, patch, jobRuns, jira, worktrees, monitors, lastRun, snapshots }: Deps) {
  const live = useRef({ jobs, jobRuns, jira, worktrees, monitors, snapshots });
  live.current = { jobs, jobRuns, jira, worktrees, monitors, snapshots };
  const running = useRef(new Set<string>());
  const last = useRef<Record<string, number>>({});

  const refresh = useCallback(
    async (job: Job, force = false) => {
      const now = Date.now();
      if (running.current.has(job.id) || (!force && now - (last.current[job.id] ?? 0) < THROTTLE_MS)) return;
      running.current.add(job.id);
      last.current[job.id] = now;
      const { jobRuns, jira, worktrees } = live.current;
      const v = reported(job, jobStages(job, jobRuns));
      // In the main checkout the branch is whatever is checked out (develop, main), not the job's: only a reported one counts.
      const wt = worktrees[job.repo]?.find((w) => w.path === job.cwd);
      const branch = wt?.isMain ? v.branch : (wt?.branch ?? v.branch ?? job.branch);
      const found: Checks = { at: now };
      let looked = false;
      try {
        const env = await envOf(job.repo, jira);
        const run = exec(job.repo);
        const ref = ticketRef(job.ticket);
        const tReq = ref && ticketRequest(ref, env);
        if (ref && tReq) {
          looked = true;
          const r = await run(tReq);
          if (r.code !== 0) found.error = (r.stderr || r.stdout).trim().slice(0, 200) || `exit ${r.code}`;
          else found.ticket = parseTicket(ref, env, r.stdout) ?? undefined;
        }
        const mReq = mrRequest(env, v.mr, branch);
        if (mReq) {
          looked = true;
          const r = await run(mReq);
          if (r.code !== 0) found.error = found.error ?? ((r.stderr || r.stdout).trim().slice(0, 200) || `exit ${r.code}`);
          else {
            const mr = parseMr(env, r.stdout);
            if (mr !== undefined) found.mr = mr;
          }
        }
      } catch (e) {
        found.error = String(e);
      }
      // What a lookup could not give, the Monitors may already know (open issues, merged merge requests).
      const snap = fromSnapshots(live.current.monitors, live.current.snapshots, job.repo, ticketRef(job.ticket), found.mr?.n ?? v.mr ?? null);
      if (!found.ticket && snap.ticket) found.ticket = snap.ticket;
      if (found.mr === undefined && snap.mr) found.mr = snap.mr;
      // Nothing to look up (no tool for this ticket, no branch) and nothing known: nothing to record, and nothing to write.
      if (looked || found.error || found.ticket || found.mr)
        await patch(job.id, (j) => ({
          checks: {
            at: now,
            ticket: found.ticket ?? j.checks?.ticket,
            mr: found.mr === undefined ? j.checks?.mr : found.mr,
            ...(found.error ? { error: found.error } : {}),
          },
          ...(branch && branch !== j.branch ? { branch } : {}),
          ...(found.ticket?.done ? { ticketDoneAt: now } : {}),
        })).catch((e) => toast.error(tr("Không lưu được job: {error}", { error: String(e) })));
      running.current.delete(job.id);
    },
    [patch],
  );

  const watched = (j: Job, now: number) =>
    !(j.closed && now - (j.closedAt ?? j.createdAt) > WATCH_CLOSED_MS) && !!(ticketRef(j.ticket) || j.branch || j.values?.mr);
  // A job showing for the first time, with nothing recent known, is looked at once.
  const started = useRef(new Set<string>());
  useEffect(() => {
    const now = Date.now();
    for (const j of jobs)
      if (!started.current.has(j.id)) {
        started.current.add(j.id);
        if (watched(j, now) && now - (j.checks?.at ?? 0) > STALE_MS) void refresh(j);
      }
  }, [jobs, refresh]);
  // A Monitor of the repo ran since last time: look again at its jobs.
  const seen = useRef<Record<string, number> | null>(null);
  useEffect(() => {
    const byRepo: Record<string, number> = {};
    for (const m of monitors) if (m.on && ["issue", "review", "ci"].includes(m.kind)) byRepo[m.repo] = Math.max(byRepo[m.repo] ?? 0, lastRun[m.id] ?? 0);
    const before = seen.current;
    seen.current = byRepo;
    if (!before) return;
    const now = Date.now();
    for (const j of live.current.jobs) if ((byRepo[j.repo] ?? 0) > (before[j.repo] ?? 0) && watched(j, now)) void refresh(j, true);
  }, [monitors, lastRun, refresh]);

  return { refresh: (job: Job) => refresh(job, true) };
}
