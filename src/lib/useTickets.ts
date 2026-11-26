import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "@/lib/i18n";
import type { JiraConfig, Monitor } from "@/lib/monitor";
import { detailRequest, listRequest, parseDetail, parseList, type Ticket, type TicketDetail, type TicketScope, type TicketSource } from "@/lib/tickets";
import { ticketRef } from "@/lib/trace";
import { envOf, execIn } from "@/lib/useJobTrace";

const MAX_REPOS = 12;
const SOURCES: TicketSource[] = ["github", "gitlab"];

/** Runs one request and returns its text, or throws the reason. */
async function run(cwd: string, req: { argv: string[]; stdin?: string; secret?: string }): Promise<string> {
  const out = await execIn(cwd)(req);
  if (out.code === null) throw new Error(tr("{command}: quá 30 giây", { command: req.argv[0] }));
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim().slice(0, 200) || `${req.argv[0]} exit ${out.code}`);
  return out.stdout;
}

/**
 * The open tickets of the repos (GitHub and GitLab issues through gh and glab) and of the Jira site of Settings ›
 * Integrations. It reads when the pane shows, when the scope changes, on request, and when a Monitor of a repo has just run:
 * there is no timer. A source that fails is named in `errors` and the others still show.
 */
export function useTickets({
  repos,
  jira,
  scope,
  active,
  monitors,
  lastRun,
}: {
  repos: string[];
  jira: JiraConfig | null;
  scope: TicketScope;
  active: boolean;
  monitors: Monitor[];
  lastRun: Record<string, number>;
}) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const token = useRef(0);
  const reposKey = repos.slice(0, MAX_REPOS).join("|");
  const cue = useMemo(() => monitors.filter((m) => m.on && m.kind === "issue").reduce((n, m) => Math.max(n, lastRun[m.id] ?? 0), 0), [monitors, lastRun]);

  const load = useCallback(async () => {
    const mine = ++token.current;
    setLoading(true);
    const found: Ticket[] = [];
    const errs: string[] = [];
    const jobs: Promise<void>[] = repos.slice(0, MAX_REPOS).map(async (repo) => {
      try {
        const env = await envOf(repo, jira);
        for (const source of SOURCES) {
          const req = listRequest(source, env, scope);
          if (req) found.push(...parseList(source, env, await run(repo, req), repo));
        }
      } catch (e) {
        errs.push(`${repo.split("/").pop()}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    if (jira) {
      jobs.push(
        (async () => {
          try {
            const req = listRequest("jira", { jira, host: null }, scope);
            if (req) found.push(...parseList("jira", { jira, host: null }, await run(repos[0] ?? "", req), null));
          } catch (e) {
            errs.push(`Jira: ${e instanceof Error ? e.message : String(e)}`);
          }
        })(),
      );
    }
    await Promise.all(jobs);
    if (mine !== token.current) return; // a newer read has started
    setTickets(found);
    setErrors(errs);
    setAt(Date.now());
    setLoading(false);
  }, [reposKey, jira, scope]);

  useEffect(() => {
    if (active) void load();
  }, [active, load, cue]);
  return { tickets, errors, loading, at, reload: load };
}

/** The title and text of a ticket given as a key or a link, read with the tool of the repo (Jira through Integrations). */
export async function readTicket(
  repo: string,
  jira: JiraConfig | null,
  source: TicketSource | null,
  input: string,
): Promise<(TicketDetail & { key: string; source: TicketSource }) | null> {
  const ref = ticketRef(input);
  if (!ref) return null;
  const env = await envOf(repo, jira);
  const src: TicketSource | null = source ?? (ref.kind === "jira" ? "jira" : env.host);
  if (!src) return null;
  const key = ref.kind === "jira" ? ref.key : `#${ref.n}`;
  const req = detailRequest({ source: src, key }, env);
  if (!req) return null;
  const detail = parseDetail(src, env, await run(repo, req), key);
  return detail ? { ...detail, key, source: src } : null;
}
