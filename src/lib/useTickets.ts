import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "@/lib/i18n";
import type { JiraConfig, Monitor } from "@/lib/monitor";
import {
  detailRequest,
  jiraNext,
  listRequest,
  parseDetail,
  parseList,
  PAGE_SIZE,
  type Page,
  type Ticket,
  type TicketDetail,
  type TicketScope,
  type TicketSource,
} from "@/lib/tickets";
import { linearError, linearNext } from "@/lib/linear";
import { ticketRef } from "@/lib/trace";
import { useLinearKey } from "@/lib/useLinearKey";
import { envOf, execIn } from "@/lib/useJobTrace";

const MAX_REPOS = 12;
/** At most this many pages of 50 of one list. */
const MAX_PAGES = 10;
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
  const linear = useLinearKey();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  /** Pages read of each list; scrolling to the end asks for one more while a list may hold more. */
  const [pages, setPages] = useState(1);
  const [more, setMore] = useState(false);
  useEffect(() => setPages(1), [scope]);
  const token = useRef(0);
  const reposKey = repos.slice(0, MAX_REPOS).join("|");
  const cue = useMemo(() => monitors.filter((m) => m.on && m.kind === "issue").reduce((n, m) => Math.max(n, lastRun[m.id] ?? 0), 0), [monitors, lastRun]);

  const load = useCallback(async () => {
    const mine = ++token.current;
    setLoading(true);
    const found: Ticket[] = [];
    const errs: string[] = [];
    let full = false;
    const jobs: Promise<void>[] = repos.slice(0, MAX_REPOS).map(async (repo) => {
      try {
        const env = await envOf(repo, jira);
        for (const source of SOURCES) {
          if (source === "github") {
            const req = listRequest(source, env, scope, { n: pages - 1 });
            if (!req) continue;
            const got = parseList(source, env, await run(repo, req), repo);
            found.push(...got);
            if (got.length >= pages * PAGE_SIZE) full = true;
            continue;
          }
          for (let n = 0; n < pages; n++) {
            const req = listRequest(source, env, scope, { n });
            if (!req) break;
            const got = parseList(source, env, await run(repo, req), repo);
            found.push(...got);
            if (got.length < PAGE_SIZE) break;
            if (n === pages - 1) full = true;
          }
        }
      } catch (e) {
        errs.push(`${repo.split("/").pop()}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    if (jira) {
      jobs.push(
        (async () => {
          try {
            let page: Page | null = { n: 0 };
            while (page && page.n < pages) {
              const req = listRequest("jira", { jira, host: null }, scope, page);
              if (!req) break;
              const out = await run(repos[0] ?? "", req);
              found.push(...parseList("jira", { jira, host: null }, out, null));
              page = jiraNext(out, page);
            }
            if (page) full = true;
          } catch (e) {
            errs.push(`Jira: ${e instanceof Error ? e.message : String(e)}`);
          }
        })(),
      );
    }
    if (linear) {
      jobs.push(
        (async () => {
          try {
            let page: Page | null = { n: 0 };
            while (page && page.n < pages) {
              const req = listRequest("linear", { jira: null, host: null }, scope, page);
              if (!req) break;
              const out = await run(repos[0] ?? "", req);
              const problem = linearError(out);
              if (problem) throw new Error(problem);
              found.push(...parseList("linear", { jira: null, host: null }, out, null));
              const next = linearNext(out);
              page = next ? { n: page.n + 1, token: next } : null;
            }
            if (page) full = true;
          } catch (e) {
            errs.push(`Linear: ${e instanceof Error ? e.message : String(e)}`);
          }
        })(),
      );
    }
    await Promise.all(jobs);
    if (mine !== token.current) return; // a newer read has started
    // a ticket read twice (gh re-reads earlier pages) is listed once
    const seen = new Set<string>();
    setTickets(found.filter((t) => !seen.has(`${t.source}|${t.repo}|${t.key}`) && !!seen.add(`${t.source}|${t.repo}|${t.key}`)));
    setMore(full && pages < MAX_PAGES);
    setErrors(errs);
    setAt(Date.now());
    setLoading(false);
  }, [reposKey, jira, linear, scope, pages]);

  useEffect(() => {
    if (active) void load();
  }, [active, load, cue]);
  const loadMore = useCallback(() => setPages((p) => (more && p < MAX_PAGES ? p + 1 : p)), [more]);
  return { tickets, errors, loading, at, reload: load, more, loadMore };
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
