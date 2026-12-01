// Looking up a job's ticket and merge request, and closing the ticket, with the tools ikeTerm already holds: the Jira
// token of Settings › Integrations, and the signed-in gh and glab. Each lookup is one `monitor_exec` request: a program and
// its arguments, never a shell line. Everything that reaches a request was checked first (src/lib/trace.ts).
// Pure code, no Tauri: src/lib/tracker.check.ts runs it under node.
import { linearCommentRequest, linearMoveRequest, linearStatesRequest, linearWriteOk, linearError, parseLinearStates, pickLinearState } from "./linear.ts";
import { jiraSecret, rollup, type JiraConfig, type Request } from "./monitor.ts";
import { numberOf, ticketRef, validBranch, type MrCheck, type TicketCheck } from "./trace.ts";
import type { Monitor, Snapshot } from "./monitor.ts";

type Say = (key: string, params?: Record<string, string | number>) => string;

/** What the lookups can use: the Jira site, and the code host of the repo (from its `origin`). */
export type Env = { jira: JiraConfig | null; host: "github" | "gitlab" | null };
export type Ref = { kind: "jira"; key: string } | { kind: "linear"; key: string } | { kind: "number"; n: string };

/** The reference of a ticket given as text. A Jira-shaped key (`IKE-77`) is a Linear issue when it was given from Linear. */
export function refFor(ticket: string, source?: string): Ref | null {
  const r = ticketRef(ticket);
  return r && r.kind === "jira" && source === "linear" ? { kind: "linear", key: r.key } : r;
}

/** The code host named by a git remote URL (`git@gitlab.x.sg:a/b.git`, `https://github.com/a/b`), or null. */
export function remoteHost(url: string): Env["host"] {
  const host = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)/i.exec(url.trim())?.[1]?.toLowerCase() ?? "";
  return host.includes("github") ? "github" : host.includes("gitlab") ? "gitlab" : null;
}

const enc = encodeURIComponent;
/** A value for a curl config line: double quotes and backslashes escaped, and no line break can get in. */
const quote = (s: string) => {
  if (/[\r\n]/.test(s)) throw new Error("line break in a curl config value");
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
};

export function jiraRequest(jira: JiraConfig, path: string, body?: unknown): Request {
  const api = `https://${jira.host}/rest/api/${jira.flavor === "cloud" ? 3 : 2}${path}`;
  const lines = [
    `url = ${quote(api)}`,
    'header = "Authorization: {{secret}}"',
    'header = "Accept: application/json"',
    ...(body === undefined ? [] : ['header = "Content-Type: application/json"', 'request = "POST"', `data = ${quote(JSON.stringify(body))}`]),
    "silent",
    "show-error",
    "fail-with-body",
    "max-time = 20",
    "",
  ];
  return { argv: ["curl", "-K", "-"], stdin: lines.join("\n"), secret: jiraSecret(jira.host) };
}

/** The request that reads a ticket, or null when this repo and this reference have no tool. */
export function ticketRequest(ref: Ref, env: Env): Request | null {
  if (ref.kind === "linear") return linearStatesRequest(ref.key);
  if (ref.kind === "jira") return env.jira ? jiraRequest(env.jira, `/issue/${enc(ref.key)}?fields=status`) : null;
  if (env.host === "github") return { argv: ["gh", "issue", "view", ref.n, "--json", "number,state,title,url"] };
  if (env.host === "gitlab") return { argv: ["glab", "api", `projects/:fullpath/issues/${ref.n}`] };
  return null;
}

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export function parseTicket(ref: Ref, env: Env, stdout: string): TicketCheck | null {
  if (ref.kind === "linear") {
    const l = parseLinearStates(stdout);
    return l ? { key: ref.key, state: l.state, done: l.stateType === "completed" || l.stateType === "canceled", url: l.url || undefined } : null;
  }
  const o = json(stdout) as Record<string, any> | null;
  if (!o || typeof o !== "object") return null;
  if (ref.kind === "jira") {
    const s = o.fields?.status;
    if (!s || typeof s.name !== "string") return null;
    return { key: ref.key, state: s.name, done: s.statusCategory?.key === "done", url: env.jira ? `https://${env.jira.host}/browse/${ref.key}` : undefined };
  }
  const state = String(o.state ?? "").toLowerCase();
  if (!state) return null;
  return { key: `#${ref.n}`, state, done: state === "closed", url: typeof (o.url ?? o.web_url) === "string" ? (o.url ?? o.web_url) : undefined };
}

const GH_FIELDS = "number,state,mergedAt,url,statusCheckRollup,reviewDecision";

/** The request that reads the merge request: by number when known, else by the job's branch. Null when neither is known. */
export function mrRequest(env: Env, mr?: string, branch?: string): Request | null {
  const n = numberOf(mr);
  if (env.host === "github") {
    if (n) return { argv: ["gh", "pr", "view", n, "--json", GH_FIELDS] };
    return validBranch(branch) ? { argv: ["gh", "pr", "list", "--head", branch, "--state", "all", "--limit", "5", "--json", GH_FIELDS] } : null;
  }
  if (env.host === "gitlab") {
    if (n) return { argv: ["glab", "api", `projects/:fullpath/merge_requests/${n}`] };
    return validBranch(branch)
      ? { argv: ["glab", "api", `projects/:fullpath/merge_requests?source_branch=${enc(branch)}&state=all&per_page=5&order_by=updated_at`] }
      : null;
  }
  return null;
}

const GL_CI: Record<string, MrCheck["ci"]> = {
  success: "success",
  failed: "failure",
  canceled: "failure",
  running: "pending",
  pending: "pending",
  created: "pending",
  preparing: "pending",
  waiting_for_resource: "pending",
};

/** The merge request the lookup found (the first of a list), null when there is none, undefined when the output is not one. */
export function parseMr(env: Env, stdout: string): MrCheck | null | undefined {
  let o = json(stdout) as any;
  if (Array.isArray(o)) o = o[0] ?? null;
  if (o === null) return stdout.trim() === "[]" ? null : undefined;
  if (typeof o !== "object") return undefined;
  if (env.host === "github") {
    if (typeof o.number !== "number") return undefined;
    const state = o.mergedAt ? "merged" : String(o.state).toUpperCase() === "CLOSED" ? "closed" : "open";
    const ci = rollup(o.statusCheckRollup);
    return {
      n: String(o.number),
      state,
      ci: ci === "failure" || ci === "pending" || ci === "success" ? ci : "none",
      review: o.reviewDecision ? String(o.reviewDecision).toLowerCase().replaceAll("_", " ") : undefined,
      url: typeof o.url === "string" ? o.url : undefined,
    };
  }
  if (typeof o.iid !== "number") return undefined;
  const state = o.state === "merged" || o.merged_at ? "merged" : o.state === "closed" ? "closed" : "open";
  return { n: String(o.iid), state, ci: GL_CI[String(o.head_pipeline?.status ?? "")] ?? "none", url: typeof o.web_url === "string" ? o.web_url : undefined };
}

export type Exec = (r: Request) => Promise<{ code: number | null; stdout: string; stderr: string }>;
export type CloseResult = { ok: true } | { ok: false; error: string };

/** A comment as one line of plain text. `{{` is broken up: the app fills `{{secret}}` into a request, so a comment must never hold it. */
const clean = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\{\{/g, "{ {")
    .trim()
    .slice(0, 1000);
const failure = (r: { code: number | null; stdout: string; stderr: string }) =>
  r.code === null ? "30 s timeout" : (r.stderr || r.stdout).trim().slice(0, 300) || `exit ${r.code}`;

/** What closing does, in lines for the user to read before confirming; null when ikeTerm has no tool for it here. */
export function closeDescribe(ref: Ref, env: Env, doneStatus: string, comment: string, say: Say): string[] | null {
  const text = clean(comment);
  if (ref.kind === "linear")
    return [
      say("Linear {key}: thêm comment", { key: ref.key }),
      `“${text}”`,
      say("Linear {key}: chuyển sang “{status}”", { key: ref.key, status: doneStatus }),
    ];
  if (ref.kind === "jira")
    return env.jira
      ? [say("Jira {key}: thêm comment", { key: ref.key }), `“${text}”`, say("Jira {key}: chuyển sang “{status}”", { key: ref.key, status: doneStatus })]
      : null;
  if (env.host === "github") return [`gh issue close ${ref.n} --comment “${text}”`];
  if (env.host === "gitlab") return [`glab issue note ${ref.n} --message “${text}”`, `glab issue close ${ref.n}`];
  return null;
}

/** Closes the ticket: finds the move, then comments, then moves. Each failing step stops the rest and says why. */
export async function closeTicket(
  exec: Exec,
  ref: Ref,
  env: Env,
  comment: string,
  doneStatus: string,
  say: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n) => String(p?.[n] ?? "")),
): Promise<CloseResult> {
  const text = clean(comment);
  const steps: Request[] = [];
  if (ref.kind === "linear") {
    const read = await exec(linearStatesRequest(ref.key)!);
    if (read.code !== 0) return { ok: false, error: failure(read) };
    const issue = parseLinearStates(read.stdout);
    if (!issue) return { ok: false, error: linearError(read.stdout) ?? say("Không đọc được issue {key} trên Linear", { key: ref.key }) };
    // Find the state first: when it does not exist, nothing is posted at all.
    const to = pickLinearState(issue.states, doneStatus);
    if (!to)
      return {
        ok: false,
        error: say("Không có trạng thái “{status}”. Có: {list}", { status: doneStatus, list: issue.states.map((s) => s.name).join(", ") || say("(không có)") }),
      };
    const sent = await exec(linearCommentRequest(issue.id, text));
    if (sent.code !== 0 || !linearWriteOk(sent.stdout, "commentCreate")) return { ok: false, error: linearError(sent.stdout) ?? failure(sent) };
    const moved = await exec(linearMoveRequest(issue.id, to.id));
    return moved.code === 0 && linearWriteOk(moved.stdout, "issueUpdate") ? { ok: true } : { ok: false, error: linearError(moved.stdout) ?? failure(moved) };
  }
  if (ref.kind === "jira") {
    const jira = env.jira;
    if (!jira) return { ok: false, error: say("Jira chưa được cấu hình") };
    const key = enc(ref.key);
    // Find the move first: when the status does not exist, nothing is posted at all.
    const list = await exec(jiraRequest(jira, `/issue/${key}/transitions`));
    if (list.code !== 0) return { ok: false, error: failure(list) };
    const found = (json(list.stdout) as { transitions?: { id?: string; name?: string; to?: { name?: string } }[] } | null)?.transitions ?? [];
    const want = doneStatus.trim().toLowerCase();
    const hit = found.find((t) => t.to?.name?.toLowerCase() === want || t.name?.toLowerCase() === want);
    if (!hit?.id)
      return {
        ok: false,
        error: say("Không có bước chuyển sang “{status}”. Có: {list}", {
          status: doneStatus,
          list:
            found
              .map((t) => t.to?.name ?? t.name)
              .filter(Boolean)
              .join(", ") || say("(không có)"),
        }),
      };
    const sent = await exec(
      jiraRequest(jira, `/issue/${key}/comment`, {
        body: jira.flavor === "cloud" ? { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] } : text,
      }),
    );
    if (sent.code !== 0) return { ok: false, error: failure(sent) };
    const moved = await exec(jiraRequest(jira, `/issue/${key}/transitions`, { transition: { id: hit.id } }));
    return moved.code === 0 ? { ok: true } : { ok: false, error: failure(moved) };
  }
  if (env.host === "github") steps.push({ argv: ["gh", "issue", "close", ref.n, "--comment", text] });
  else if (env.host === "gitlab") steps.push({ argv: ["glab", "issue", "note", ref.n, "--message", text] }, { argv: ["glab", "issue", "close", ref.n] });
  else return { ok: false, error: say("Repo này chưa biết là GitHub hay GitLab") };
  for (const s of steps) {
    const r = await exec(s);
    if (r.code !== 0) return { ok: false, error: failure(r) };
  }
  return { ok: true };
}

/**
 * What the Monitors of a repo already know, for a lookup that could not be made (no tool, or it failed). The open issues of a
 * GitHub or GitLab issue monitor say a ticket is open; the merged merge requests of a CI monitor (ids `m<number>`) say one is
 * merged. A Jira monitor's list tells nothing about done, so it is not used. Null when the Monitors know nothing.
 */
export function fromSnapshots(
  monitors: Monitor[],
  snapshots: Record<string, Snapshot>,
  repo: string,
  ref: Ref | null,
  mr: string | null,
): { ticket?: TicketCheck; mr?: MrCheck } {
  const mine = monitors.filter((m) => m.repo === repo && m.on);
  const out: { ticket?: TicketCheck; mr?: MrCheck } = {};
  if (ref?.kind === "number" && mine.some((m) => m.kind === "issue" && (m.tool === "github" || m.tool === "gitlab") && snapshots[m.id]?.[`#${ref.n}`]))
    out.ticket = { key: `#${ref.n}`, state: "open", done: false };
  if (mr && mine.some((m) => m.kind === "ci" && snapshots[m.id]?.[`m${mr}`]?.state === "merged")) out.mr = { n: mr, state: "merged", ci: "none" };
  return out;
}

/** A status the user may ask ikeTerm to set: a Jira status by name, or `open` / `closed` for a GitHub or GitLab issue. */
const STATUS_NAME = /^[\p{L}\p{N} _./&()+-]{1,60}$/u;
export const validStatus = (s: string) => STATUS_NAME.test(s.trim());

/** What setting a status does, in lines for the user to read before confirming; null when ikeTerm has no tool for it here. */
export function statusDescribe(ref: Ref, env: Env, status: string, say: Say): string[] | null {
  const target = status.trim();
  if (!validStatus(target)) return null;
  if (ref.kind === "linear") return [say("Linear {key}: chuyển sang “{status}”", { key: ref.key, status: target })];
  if (ref.kind === "jira") return env.jira ? [say("Jira {key}: chuyển sang “{status}”", { key: ref.key, status: target })] : null;
  const word = target.toLowerCase();
  if (word !== "open" && word !== "closed") return null;
  if (env.host === "github") return [word === "closed" ? `gh issue close ${ref.n}` : `gh issue reopen ${ref.n}`];
  if (env.host === "gitlab") return [word === "closed" ? `glab issue close ${ref.n}` : `glab issue reopen ${ref.n}`];
  return null;
}

export type StatusResult = { ok: true } | { ok: false; error: string; available?: string[] };

/**
 * Sets a status on a ticket and nothing else: no comment. Jira: finds the move by the status it leads to (or its name) and
 * sends it; when there is none the available statuses come back. GitHub and GitLab: close or reopen. Each failing step
 * stops and says why.
 */
export async function setTicketStatus(
  exec: Exec,
  ref: Ref,
  env: Env,
  status: string,
  say: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n) => String(p?.[n] ?? "")),
): Promise<StatusResult> {
  const target = status.trim();
  if (!validStatus(target)) return { ok: false, error: say("Trạng thái không hợp lệ.") };
  if (ref.kind === "linear") {
    const read = await exec(linearStatesRequest(ref.key)!);
    if (read.code !== 0) return { ok: false, error: failure(read) };
    const issue = parseLinearStates(read.stdout);
    if (!issue) return { ok: false, error: linearError(read.stdout) ?? say("Không đọc được issue {key} trên Linear", { key: ref.key }) };
    const to = pickLinearState(issue.states, target);
    const available = issue.states.map((s) => s.name);
    if (!to)
      return {
        ok: false,
        available,
        error: say("Không có trạng thái “{status}”. Có: {list}", { status: target, list: available.join(", ") || say("(không có)") }),
      };
    const moved = await exec(linearMoveRequest(issue.id, to.id));
    return moved.code === 0 && linearWriteOk(moved.stdout, "issueUpdate") ? { ok: true } : { ok: false, error: linearError(moved.stdout) ?? failure(moved) };
  }
  if (ref.kind === "jira") {
    const jira = env.jira;
    if (!jira) return { ok: false, error: say("Jira chưa được cấu hình") };
    const key = enc(ref.key);
    const list = await exec(jiraRequest(jira, `/issue/${key}/transitions`));
    if (list.code !== 0) return { ok: false, error: failure(list) };
    const found = (json(list.stdout) as { transitions?: { id?: string; name?: string; to?: { name?: string } }[] } | null)?.transitions ?? [];
    const want = target.toLowerCase();
    const hit = found.find((t) => t.to?.name?.toLowerCase() === want || t.name?.toLowerCase() === want);
    const available = found.map((t) => t.to?.name ?? t.name).filter((n): n is string => !!n);
    if (!hit?.id)
      return {
        ok: false,
        available,
        error: say("Không có bước chuyển sang “{status}”. Có: {list}", { status: target, list: available.join(", ") || say("(không có)") }),
      };
    const moved = await exec(jiraRequest(jira, `/issue/${key}/transitions`, { transition: { id: hit.id } }));
    return moved.code === 0 ? { ok: true } : { ok: false, error: failure(moved) };
  }
  const word = target.toLowerCase();
  if (word !== "open" && word !== "closed") return { ok: false, error: say("GitHub và GitLab chỉ có hai trạng thái: open hoặc closed.") };
  const argv =
    env.host === "github"
      ? ["gh", "issue", word === "closed" ? "close" : "reopen", ref.n]
      : env.host === "gitlab"
        ? ["glab", "issue", word === "closed" ? "close" : "reopen", ref.n]
        : null;
  if (!argv) return { ok: false, error: say("Repo này chưa biết là GitHub hay GitLab") };
  const r = await exec({ argv });
  return r.code === 0 ? { ok: true } : { ok: false, error: failure(r) };
}
