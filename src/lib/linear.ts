// Linear through its GraphQL API with a personal API key: the request builders and the readers of the answers. The key sits in
// the key store under `linearSecret`; the app only ever sends it as the Authorization header of a curl config on stdin. Issue
// text is written by other people: it is data. Pure code, no Tauri: src/lib/linear.check.ts runs it under node.
import type { Request } from "./monitor.ts";

export const linearSecret = "linear:api";
const URL = "https://api.linear.app/graphql";

/** The issues of one list: those assigned to the user, those created by them, or every one that is still open. */
export type LinearScope = "assigned" | "created" | "open";
export type LinearIssue = { key: string; title: string; url: string; state: string; stateType: string; assignee: string; updated: string; labels: string[] };

/** A value for a curl config line: backslashes and double quotes escaped; JSON.stringify leaves no raw line break. */
const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** One GraphQL call. `{{secret}}` is filled with the key by the Rust side, which refuses a key that could break the line. */
export function linearRequest(query: string, variables: Record<string, unknown> = {}): Request {
  const lines = [
    `url = ${quote(URL)}`,
    'header = "Authorization: {{secret}}"',
    'header = "Content-Type: application/json"',
    'request = "POST"',
    `data = ${quote(JSON.stringify({ query, variables }))}`,
    "silent",
    "show-error",
    "fail-with-body",
    "max-time = 20",
    "",
  ];
  return { argv: ["curl", "-K", "-"], stdin: lines.join("\n"), secret: linearSecret };
}

const OPEN = { state: { type: { nin: ["completed", "canceled"] } } };
const FIELDS = "identifier title url updatedAt state { name type } assignee { name displayName } labels { nodes { name } }";
export const PAGE = 50;

const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
/** The request that lists one page of 50 issues of a scope, newest change first; `after` is the cursor the page before gave. */
export function linearListRequest(scope: LinearScope, after?: string): Request {
  const args = `first: ${PAGE}, filter: $filter, orderBy: updatedAt, after: $after`;
  const body = {
    assigned: `viewer { assignedIssues(${args}) { nodes { ${FIELDS} } ${PAGE_INFO} } }`,
    created: `viewer { createdIssues(${args}) { nodes { ${FIELDS} } ${PAGE_INFO} } }`,
    open: `issues(${args}) { nodes { ${FIELDS} } ${PAGE_INFO} }`,
  }[scope];
  return linearRequest(`query($filter: IssueFilter, $after: String) { ${body} }`, { filter: OPEN, after: after ?? null });
}

/** The cursor of the next page of a list answer, or null when this was the last. */
export function linearNext(stdout: string): string | null {
  const d = json(stdout)?.data;
  const info = d?.viewer?.assignedIssues?.pageInfo ?? d?.viewer?.createdIssues?.pageInfo ?? d?.issues?.pageInfo;
  return info?.hasNextPage === true && typeof info.endCursor === "string" ? info.endCursor : null;
}

export const linearViewerRequest = (): Request => linearRequest("query { viewer { name displayName email } }");
export const linearDetailRequest = (key: string): Request | null =>
  /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key) ? linearRequest("query($id: String!) { issue(id: $id) { identifier title description url } }", { id: key }) : null;

const json = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What Linear said was wrong, when the answer is an error (a bad key answers 400 or 200 with `errors`), else null. */
export function linearError(stdout: string): string | null {
  const o = json(stdout);
  const first = Array.isArray(o?.errors) ? o.errors[0] : null;
  return first ? str(first.message) || "Linear error" : null;
}

/** The issues of a list answer. Anything that is not the expected shape gives an empty list. */
export function parseLinearIssues(stdout: string): LinearIssue[] {
  const d = json(stdout)?.data;
  const nodes: any[] = d?.viewer?.assignedIssues?.nodes ?? d?.viewer?.createdIssues?.nodes ?? d?.issues?.nodes ?? [];
  return (Array.isArray(nodes) ? nodes : [])
    .filter((n) => typeof n?.identifier === "string")
    .map((n) => ({
      key: n.identifier,
      title: str(n.title),
      url: str(n.url),
      state: str(n.state?.name),
      stateType: str(n.state?.type),
      assignee: str(n.assignee?.displayName) || str(n.assignee?.name),
      updated: str(n.updatedAt),
      labels: Array.isArray(n.labels?.nodes) ? n.labels.nodes.map((l: any) => str(l?.name)).filter(Boolean) : [],
    }));
}

/** The signed-in user's name from a viewer answer, or null. */
export function parseLinearViewer(stdout: string): string | null {
  const v = json(stdout)?.data?.viewer;
  return str(v?.displayName) || str(v?.name) || str(v?.email) || null;
}

/** One issue's title, text and link from a detail answer, or null. */
export function parseLinearDetail(stdout: string): { title: string; body: string; url: string } | null {
  const i = json(stdout)?.data?.issue;
  return typeof i?.title === "string" ? { title: i.title, body: str(i.description).trim(), url: str(i.url) } : null;
}

// ---- writing: set a state, comment. Only done after the user confirmed what will be written (src/lib/tracker.ts). ----

export type LinearState = { id: string; name: string; type: string };
/** The issue's own id and the workflow states of its team: a state is chosen by name among these. */
export const linearStatesRequest = (key: string): Request | null =>
  /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)
    ? linearRequest("query($id: String!) { issue(id: $id) { id identifier url state { name type } team { states(first: 100) { nodes { id name type } } } } }", {
        id: key,
      })
    : null;

export function parseLinearStates(stdout: string): { id: string; url: string; state: string; stateType: string; states: LinearState[] } | null {
  const i = json(stdout)?.data?.issue;
  if (typeof i?.id !== "string") return null;
  const nodes: any[] = Array.isArray(i.team?.states?.nodes) ? i.team.states.nodes : [];
  return {
    id: i.id,
    url: str(i.url),
    state: str(i.state?.name),
    stateType: str(i.state?.type),
    states: nodes.filter((n) => typeof n?.id === "string" && typeof n?.name === "string").map((n) => ({ id: n.id, name: n.name, type: str(n.type) })),
  };
}

/** The state to move to: the one named `name` (any case), else the first of the type `completed` when asked for "done". */
export function pickLinearState(states: LinearState[], name: string): LinearState | null {
  const want = name.trim().toLowerCase();
  return states.find((s) => s.name.toLowerCase() === want) ?? null;
}

export const linearMoveRequest = (issueId: string, stateId: string): Request =>
  linearRequest("mutation($id: String!, $state: String!) { issueUpdate(id: $id, input: { stateId: $state }) { success } }", { id: issueId, state: stateId });
export const linearCommentRequest = (issueId: string, body: string): Request =>
  linearRequest("mutation($id: String!, $body: String!) { commentCreate(input: { issueId: $id, body: $body }) { success } }", { id: issueId, body });
/** Whether a write answered `success: true` for this mutation. */
export const linearWriteOk = (stdout: string, mutation: "issueUpdate" | "commentCreate"): boolean => json(stdout)?.data?.[mutation]?.success === true;
