// Linear through its GraphQL API with a personal API key: the request builders and the readers of the answers. The key sits in
// the keychain under `linearSecret`; the app only ever sends it as the Authorization header of a curl config on stdin. Issue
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

/** The request that lists up to 50 issues of a scope, newest change first. */
export function linearListRequest(scope: LinearScope): Request {
  const args = `first: ${PAGE}, filter: $filter, orderBy: updatedAt`;
  const body = {
    assigned: `viewer { assignedIssues(${args}) { nodes { ${FIELDS} } } }`,
    created: `viewer { createdIssues(${args}) { nodes { ${FIELDS} } } }`,
    open: `issues(${args}) { nodes { ${FIELDS} } }`,
  }[scope];
  return linearRequest(`query($filter: IssueFilter) { ${body} }`, { filter: OPEN });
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
