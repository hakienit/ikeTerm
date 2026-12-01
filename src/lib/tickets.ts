// Tickets from the tools ikeTerm already holds (Jira through Integrations, gh, glab): the lists the Tasks pane shows, the
// text of one ticket, and what an assignment to an agent is made of. Every request is a program and its arguments, never a
// shell line. Ticket text is written by other people: it is data, shown and read before it is sent anywhere.
// Pure code, no Tauri: src/lib/tickets.check.ts runs it under node.
import { jiraRequest, type Env } from "./tracker.ts";
import type { Request } from "./monitor.ts";
import { linearDetailRequest, linearListRequest, parseLinearDetail, parseLinearIssues } from "./linear.ts";

export type TicketSource = "jira" | "linear" | "github" | "gitlab";
export type TicketScope = "assigned" | "created" | "open";
export type Ticket = {
  /** `PROJ-12`, or `#12`. */
  key: string;
  title: string;
  url: string;
  state: string;
  source: TicketSource;
  /** The repo of a GitHub or GitLab issue; Jira tickets belong to no repo until one is chosen. */
  repo: string | null;
  labels: string[];
  /** Who the ticket is assigned to, and when it last changed (ISO), when the tracker says. */
  assignee?: string;
  updated?: string;
};

const enc = encodeURIComponent;
const JQL: Record<TicketScope, string> = {
  assigned: "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
  created: "reporter = currentUser() AND statusCategory != Done ORDER BY updated DESC",
  open: "statusCategory != Done ORDER BY updated DESC",
};

/** The request that lists open tickets of one source and scope, or null when this repo has no such tool. */
export const PAGE_SIZE = 50;
/** One page of a list: its number from 0, and for Jira Cloud the token the previous page gave. */
export type Page = { n: number; token?: string };

/** The request that lists one page of open tickets of one source and scope, or null when this repo has no such tool. */
export function listRequest(source: TicketSource, env: Env, scope: TicketScope, page: Page = { n: 0 }): Request | null {
  const size = PAGE_SIZE;
  // Linear has no repo and no site setting: the caller asks only when a key is saved. One page of 50.
  if (source === "linear") return page.n === 0 || page.token ? linearListRequest(scope, page.token) : null;
  if (source === "jira") {
    if (!env.jira) return null;
    const q = `jql=${enc(JQL[scope])}&fields=summary,status,labels,assignee,updated&maxResults=${size}`;
    if (env.jira.flavor === "cloud") return jiraRequest(env.jira, `/search/jql?${q}${page.token ? `&nextPageToken=${enc(page.token)}` : ""}`);
    return jiraRequest(env.jira, `/search?${q}&startAt=${page.n * size}`);
  }
  if (source === "github") {
    if (env.host !== "github") return null;
    const who = scope === "assigned" ? ["--assignee", "@me"] : scope === "created" ? ["--author", "@me"] : [];
    // gh has no page: each page asks for everything up to it, and the earlier ones are dropped by the caller
    return {
      argv: [
        "gh",
        "issue",
        "list",
        "--state",
        "open",
        "--limit",
        String((page.n + 1) * size),
        ...who,
        "--json",
        "number,title,url,labels,state,assignees,updatedAt",
      ],
    };
  }
  if (env.host !== "gitlab") return null;
  const gl = { assigned: "assigned_to_me", created: "created_by_me", open: "all" }[scope];
  return { argv: ["glab", "api", `projects/:fullpath/issues?scope=${gl}&state=opened&per_page=${size}&page=${page.n + 1}`] };
}

/** What follows a Jira page: Cloud gives a token, Server a count. Null when this was the last page. */
export function jiraNext(stdout: string, page: Page): Page | null {
  const o = json(stdout) as { nextPageToken?: unknown; isLast?: unknown; total?: unknown; issues?: unknown[] } | null;
  if (!o) return null;
  if (typeof o.nextPageToken === "string" && o.isLast !== true) return { n: page.n + 1, token: o.nextPageToken };
  if (typeof o.total === "number" && (page.n + 1) * PAGE_SIZE < o.total) return { n: page.n + 1 };
  return null;
}

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** Assignee and update time, only when known. */
const opt = (assignee: string, updated: string) => ({ ...(assignee ? { assignee } : {}), ...(updated ? { updated } : {}) });

/** The tickets a list answer holds. Anything that is not the expected shape gives an empty list. */
export function parseList(source: TicketSource, env: Env, stdout: string, repo: string | null): Ticket[] {
  if (source === "linear")
    return parseLinearIssues(stdout).map((i) => ({
      key: i.key,
      title: i.title,
      url: i.url,
      state: i.state,
      source,
      repo: null,
      labels: i.labels,
      ...opt(i.assignee, i.updated),
    }));
  const o = json(stdout) as any;
  if (source === "jira") {
    const issues: any[] = Array.isArray(o?.issues) ? o.issues : [];
    return issues
      .filter((i) => typeof i?.key === "string")
      .map((i) => ({
        key: i.key,
        title: str(i.fields?.summary),
        url: env.jira ? `https://${env.jira.host}/browse/${i.key}` : "",
        state: str(i.fields?.status?.name),
        source,
        repo: null,
        labels: Array.isArray(i.fields?.labels) ? i.fields.labels.filter((l: unknown) => typeof l === "string") : [],
        ...opt(str(i.fields?.assignee?.displayName), str(i.fields?.updated)),
      }));
  }
  const list: any[] = Array.isArray(o) ? o : [];
  if (source === "github")
    return list
      .filter((i) => typeof i?.number === "number")
      .map((i) => ({
        key: `#${i.number}`,
        title: str(i.title),
        url: str(i.url),
        state: str(i.state).toLowerCase(),
        source,
        repo,
        labels: (i.labels ?? []).map((l: any) => str(l?.name)).filter(Boolean),
        ...opt(str(i.assignees?.[0]?.login), str(i.updatedAt)),
      }));
  return list
    .filter((i) => typeof i?.iid === "number")
    .map((i) => ({
      key: `#${i.iid}`,
      title: str(i.title),
      url: str(i.web_url),
      state: str(i.state),
      source,
      repo,
      labels: Array.isArray(i.labels) ? i.labels.filter((l: unknown) => typeof l === "string") : [],
      ...opt(str(i.assignees?.[0]?.username ?? i.assignee?.username), str(i.updated_at)),
    }));
}

/** The text of a Jira Cloud description (Atlassian document format), as plain lines. */
export function adfText(node: unknown): string {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === "text") return str(n.text);
  if (n.type === "hardBreak") return "\n";
  const inner = (n.content ?? []).map(adfText).join("");
  if (n.type === "listItem") return `- ${inner.trimEnd()}\n`;
  return n.type === "paragraph" || n.type === "heading" || n.type === "codeBlock" ? `${inner}\n` : inner;
}

/** The request that reads one ticket's title and description. The key was checked by the caller (src/lib/trace.ts). */
export function detailRequest(t: Pick<Ticket, "source" | "key">, env: Env): Request | null {
  const number = t.key.replace(/^#/, "");
  if (t.source === "linear") return linearDetailRequest(t.key);
  if (t.source === "jira")
    return env.jira && /^[A-Z][A-Z0-9_]*-\d+$/.test(t.key) ? jiraRequest(env.jira, `/issue/${enc(t.key)}?fields=summary,description`) : null;
  if (!/^\d+$/.test(number)) return null;
  if (t.source === "github") return env.host === "github" ? { argv: ["gh", "issue", "view", number, "--json", "number,title,url,body"] } : null;
  return env.host === "gitlab" ? { argv: ["glab", "api", `projects/:fullpath/issues/${number}`] } : null;
}

export type TicketDetail = { title: string; body: string; url: string };
export function parseDetail(source: TicketSource, env: Env, stdout: string, key: string): TicketDetail | null {
  if (source === "linear") return parseLinearDetail(stdout);
  const o = json(stdout) as any;
  if (!o || typeof o !== "object") return null;
  if (source === "jira")
    return typeof o.fields?.summary === "string"
      ? { title: o.fields.summary, body: adfText(o.fields.description).trim(), url: env.jira ? `https://${env.jira.host}/browse/${key}` : "" }
      : null;
  if (source === "github") return typeof o.title === "string" ? { title: o.title, body: str(o.body).trim(), url: str(o.url) } : null;
  return typeof o.title === "string" ? { title: o.title, body: str(o.description).trim(), url: str(o.web_url) } : null;
}

export const MAX_BODY = 4000;

/** The task an agent is given for a ticket: title, link and description, the description cut to a size a prompt can hold. */
export function taskText(t: { key: string; title: string; url: string }, body: string): string {
  const text = body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n[cut: ${body.length - MAX_BODY} more characters]` : body;
  return [`${t.title} (${t.key})`, t.url, text ? `\n${text}` : ""].filter((x) => x !== "").join("\n");
}

/** A git branch and worktree name for a ticket: its key and the start of its title, lowercase ASCII with dashes. */
export function ticketBranch(key: string, title: string): string {
  const ascii = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const k = key.startsWith("#") ? `issue-${key.slice(1)}` : ascii(key);
  const words = ascii(title).split("-").filter(Boolean).slice(0, 5).join("-");
  return [k, words].filter(Boolean).join("-").slice(0, 48).replace(/-+$/, "");
}

/** The id an assignment is recorded under: one per repo and ticket, however many times it is listed. */
export const assignKey = (repo: string, key: string) => `${repo}|${key}`;

/** `base`, or `base-2`, `base-3`… when the name is taken. */
export function uniqueName(base: string, used: string[]): string {
  const taken = new Set(used);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}
