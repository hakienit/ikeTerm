// Run: node --experimental-strip-types src/lib/tracker.check.ts
import { closeDescribe, closeTicket, mrRequest, parseMr, parseTicket, remoteHost, ticketRequest, type Env } from "./tracker.ts";
import type { Request } from "./monitor.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const jira = { host: "acme.atlassian.net", flavor: "cloud" as const, email: "a@b.c" };
const gh: Env = { jira: null, host: "github" };
const gl: Env = { jira, host: "gitlab" };
const say = (k: string, p?: Record<string, string | number>) => (p ? k.replace(/\{(\w+)\}/g, (_, n) => String(p[n])) : k);

eq(
  [
    remoteHost("git@gitlab.example.com:a/b.git"),
    remoteHost("https://github.com/a/b"),
    remoteHost("ssh://git@github.com/a/b"),
    remoteHost("https://bitbucket.org/a/b"),
  ],
  ["gitlab", "github", "github", null],
  "the host of a remote",
);

// requests are programs and arguments; nothing goes through a shell
eq(ticketRequest({ kind: "number", n: "12" }, gh)?.argv, ["gh", "issue", "view", "12", "--json", "number,state,title,url"], "gh issue");
eq(ticketRequest({ kind: "number", n: "12" }, gl)?.argv, ["glab", "api", "projects/:fullpath/issues/12"], "glab issue");
eq(ticketRequest({ kind: "number", n: "12" }, { jira: null, host: null }), null, "no host, no tool");
const jr = ticketRequest({ kind: "jira", key: "TB-214" }, gl)!;
eq([jr.argv, jr.secret], [["curl", "-K", "-"], "jira:acme.atlassian.net"], "jira goes through curl with the keychain token");
eq(jr.stdin!.includes('url = "https://acme.atlassian.net/rest/api/3/issue/TB-214?fields=status"'), true, "the issue url");
eq(ticketRequest({ kind: "jira", key: "TB-214" }, gh), null, "jira not configured");
eq(mrRequest(gh, "482")?.argv.slice(0, 4), ["gh", "pr", "view", "482"], "by number");
eq(mrRequest(gh, undefined, "feat/csv")?.argv.slice(0, 5), ["gh", "pr", "list", "--head", "feat/csv"], "by branch");
eq(
  mrRequest(gl, undefined, "feat/csv")?.argv[2],
  "projects/:fullpath/merge_requests?source_branch=feat%2Fcsv&state=all&per_page=5&order_by=updated_at",
  "gitlab by branch, encoded",
);
eq(
  [mrRequest(gh, "1; rm -rf", "--upload-pack=x"), mrRequest(gh), mrRequest({ jira: null, host: null }, "1")],
  [null, null, null],
  "bad or missing input gives no request",
);

// reading the answers
eq(
  parseTicket({ kind: "jira", key: "TB-214" }, gl, JSON.stringify({ fields: { status: { name: "Done", statusCategory: { key: "done" } } } })),
  { key: "TB-214", state: "Done", done: true, url: "https://acme.atlassian.net/browse/TB-214" },
  "jira done",
);
eq(
  parseTicket({ kind: "jira", key: "TB-214" }, gl, JSON.stringify({ fields: { status: { name: "In Progress", statusCategory: { key: "indeterminate" } } } }))
    ?.done,
  false,
  "jira open",
);
eq(
  parseTicket({ kind: "number", n: "7" }, gh, JSON.stringify({ state: "CLOSED", url: "https://github.com/o/r/issues/7" })),
  { key: "#7", state: "closed", done: true, url: "https://github.com/o/r/issues/7" },
  "gh closed",
);
eq(parseTicket({ kind: "number", n: "7" }, gh, "not json"), null, "garbage");
eq(
  parseMr(
    gh,
    JSON.stringify([
      { number: 9, state: "MERGED", mergedAt: "2026-11-27", url: "u", statusCheckRollup: [{ conclusion: "SUCCESS" }], reviewDecision: "APPROVED" },
    ]),
  ),
  { n: "9", state: "merged", ci: "success", review: "approved", url: "u" },
  "gh merged",
);
eq(parseMr(gh, JSON.stringify({ number: 9, state: "OPEN", statusCheckRollup: [{ conclusion: "FAILURE" }] }))?.ci, "failure", "gh red ci");
eq(
  parseMr(gl, JSON.stringify([{ iid: 482, state: "opened", head_pipeline: { status: "running" }, web_url: "w" }])),
  { n: "482", state: "open", ci: "pending", url: "w" },
  "gitlab open",
);
eq(parseMr(gl, JSON.stringify({ iid: 5, state: "merged", head_pipeline: { status: "failed" } }))?.state, "merged", "gitlab merged");
eq([parseMr(gh, "[]"), parseMr(gh, "nope"), parseMr(gl, "{}")], [null, undefined, undefined], "no MR, garbage, wrong shape");

// closing: what it says, and what it runs, in order
eq(closeDescribe({ kind: "number", n: "7" }, gh, "Done", "MR 9 merged", say), ["gh issue close 7 --comment “MR 9 merged”"], "describe gh");
eq(closeDescribe({ kind: "number", n: "7" }, { jira: null, host: null }, "Done", "x", say), null, "no tool: nothing to describe");
const ran: Request[] = [];
const ok =
  (stdout = "") =>
  async (r: Request) => (ran.push(r), { code: 0, stdout, stderr: "" });
eq(await closeTicket(ok(), { kind: "number", n: "7" }, gh, "done", "Done"), { ok: true }, "gh close");
eq(
  ran.map((r) => r.argv),
  [["gh", "issue", "close", "7", "--comment", "done"]],
  "one command",
);
ran.length = 0;
await closeTicket(ok(), { kind: "number", n: "7" }, gl, "done", "Done");
eq(
  ran.map((r) => r.argv.slice(0, 3)),
  [
    ["glab", "issue", "note"],
    ["glab", "issue", "close"],
  ],
  "glab: the note, then the close",
);

// Jira: the comment first, then the move by the transition id found
ran.length = 0;
const transitions = JSON.stringify({
  transitions: [
    { id: "11", name: "Start", to: { name: "In Progress" } },
    { id: "31", name: "Finish", to: { name: "Done" } },
  ],
});
const jiraExec = async (r: Request) => (
  ran.push(r),
  { code: 0, stdout: r.stdin!.includes("/transitions") && !r.stdin!.includes("POST") ? transitions : "", stderr: "" }
);
eq(await closeTicket(jiraExec, { kind: "jira", key: "TB-214" }, gl, "MR !482 merged", "done"), { ok: true }, "jira close");
eq(
  ran.map((r) => (r.stdin!.includes("POST") ? "POST " : "GET ") + /url = "([^"]+)"/.exec(r.stdin!)![1].split("/api/3")[1]),
  ["GET /issue/TB-214/transitions", "POST /issue/TB-214/comment", "POST /issue/TB-214/transitions"],
  "find the move, comment, move",
);
eq(
  ran[2].stdin!.includes('data = "{\\"transition\\":{\\"id\\":\\"31\\"}}"'),
  true,
  "the move uses the transition id, matched by the target status name case-insensitively",
);
eq(ran[1].stdin!.includes('\\"type\\":\\"doc\\"'), true, "Jira Cloud takes an ADF comment");
eq(
  ran.every((r) => r.secret === "jira:acme.atlassian.net" && r.stdin!.includes("{{secret}}")),
  true,
  "the token is filled in by the app, never written here",
);

// an unknown status names the ones that exist; nothing is moved
ran.length = 0;
const miss = await closeTicket(jiraExec, { kind: "jira", key: "TB-214" }, gl, "x", "Shipped");
eq(miss.ok === false && miss.error.includes("In Progress, Done"), true, "the available statuses are named");
eq(ran.filter((r) => r.stdin!.includes("POST")).length, 0, "nothing was posted: no comment, no move");

// a failing step stops the rest
ran.length = 0;
const fail = await closeTicket(async (r) => (ran.push(r), { code: 22, stdout: "", stderr: "403 Forbidden" }), { kind: "jira", key: "TB-214" }, gl, "x", "Done");
eq([fail, ran.length], [{ ok: false, error: "403 Forbidden" }, 1], "stopped at the first failure");
eq((await closeTicket(async () => ({ code: null, stdout: "", stderr: "" }), { kind: "number", n: "7" }, gh, "x", "Done")).ok, false, "a timeout is a failure");

// injection: a comment or status with quotes and line breaks stays inside its one config value
ran.length = 0;
await closeTicket(
  jiraExec,
  { kind: "jira", key: "TB-214" },
  { jira: { ...jira, flavor: "server" }, host: null },
  'x"\nurl = "https://evil.example"\nheader = "X: y',
  "Done",
);
const body = ran.find((r) => r.stdin!.includes("/comment"))!.stdin!;
const known = /^(url|header|request|data) = ".*"$|^(silent|show-error|fail-with-body)$|^max-time = 20$|^$/;
eq(
  body.split("\n").every((l) => known.test(l)),
  true,
  "every config line is one we wrote",
);
eq(body.split("\n").filter((l) => l.startsWith("url = ")).length, 1, "no second url line");
eq(
  body.includes("evil") && body.split("\n").some((l) => l.startsWith("url = ") && l.includes("evil") && !l.startsWith('url = "https://acme')),
  false,
  "the comment is data, not config",
);
eq(
  await closeTicket(ok(), { kind: "number", n: "7" }, { jira: null, host: null }, "x", "Done"),
  { ok: false, error: "Repo này chưa biết là GitHub hay GitLab" },
  "unknown host",
);
// what the Monitors already know stands in for a lookup that could not be made
import { fromSnapshots } from "./tracker.ts";
const mon = (id: string, kind: string, tool: string, repo = "/r/app", on = true) => ({ id, kind, tool, repo, on }) as any;
const snaps = {
  m1: { "#12": { state: "bug|2", title: "x" } },
  m2: { m482: { state: "merged", title: "y" } },
  m3: { "TB-214": { state: "In Progress", title: "z" } },
};
const ms = [mon("m1", "issue", "github"), mon("m2", "ci", "gitlab"), mon("m3", "issue", "jira")];
eq(
  fromSnapshots(ms, snaps, "/r/app", { kind: "number", n: "12" }, "482"),
  { ticket: { key: "#12", state: "open", done: false }, mr: { n: "482", state: "merged", ci: "none" } },
  "an open issue and a merged MR",
);
eq(fromSnapshots(ms, snaps, "/r/app", { kind: "jira", key: "TB-214" }, null), {}, "a Jira list says nothing about done");
eq(fromSnapshots(ms, snaps, "/r/other", { kind: "number", n: "12" }, "482"), {}, "another repo's monitors do not count");
eq(fromSnapshots([mon("m1", "issue", "github", "/r/app", false)], snaps, "/r/app", { kind: "number", n: "12" }, null), {}, "a monitor that is off is not used");
// setting a status: Jira moves by the status it leads to, GitHub and GitLab close or reopen; nothing else is written
import { setTicketStatus, statusDescribe, validStatus } from "./tracker.ts";
eq(
  [validStatus("In Progress"), validStatus("Done"), validStatus('x"; ls'), validStatus(""), validStatus("a".repeat(61)), validStatus("Đang làm")],
  [true, true, false, false, false, true],
  "status names",
);
eq(statusDescribe({ kind: "jira", key: "TB-214" }, gl, "In Review", say), ["Jira TB-214: chuyển sang “In Review”"], "describe jira");
eq(
  [
    statusDescribe({ kind: "number", n: "7" }, gh, "closed", say),
    statusDescribe({ kind: "number", n: "7" }, gh, "OPEN", say),
    statusDescribe({ kind: "number", n: "7" }, gl, "closed", say),
  ],
  [["gh issue close 7"], ["gh issue reopen 7"], ["glab issue close 7"]],
  "describe gh and glab",
);
eq(
  [
    statusDescribe({ kind: "number", n: "7" }, gh, "In Progress", say),
    statusDescribe({ kind: "jira", key: "TB-1" }, gh, "Done", say),
    statusDescribe({ kind: "number", n: "7" }, { jira: null, host: null }, "closed", say),
  ],
  [null, null, null],
  "no action for what the tool cannot do",
);
const moves = JSON.stringify({
  transitions: [
    { id: "11", name: "Start", to: { name: "In Progress" } },
    { id: "21", name: "Review", to: { name: "In Review" } },
  ],
});
ran.length = 0;
const jx = async (r: Request) => (ran.push(r), { code: 0, stdout: r.stdin!.includes("POST") ? "" : moves, stderr: "" });
eq(await setTicketStatus(jx, { kind: "jira", key: "TB-214" }, gl, "in review"), { ok: true }, "jira set");
eq(
  ran.map((r) => (r.stdin!.includes("POST") ? "POST " : "GET ") + /url = "([^"]+)"/.exec(r.stdin!)![1].split("/api/3")[1]),
  ["GET /issue/TB-214/transitions", "POST /issue/TB-214/transitions"],
  "find the move, then move: no comment",
);
eq(ran[1].stdin!.includes('data = "{\\"transition\\":{\\"id\\":\\"21\\"}}"'), true, "the transition id found");
ran.length = 0;
const none = await setTicketStatus(jx, { kind: "jira", key: "TB-214" }, gl, "Done");
eq(
  [none.ok, (none as any).available, ran.filter((r) => r.stdin!.includes("POST")).length],
  [false, ["In Progress", "In Review"], 0],
  "an unknown status names the available ones and posts nothing",
);
ran.length = 0;
eq(await setTicketStatus(ok(), { kind: "number", n: "7" }, gh, "reopen".replace("reopen", "open")), { ok: true }, "gh reopen");
eq(
  ran.map((r) => r.argv),
  [["gh", "issue", "reopen", "7"]],
  "one command",
);
eq((await setTicketStatus(ok(), { kind: "number", n: "7" }, gh, "In Progress")).ok, false, "github has no other status");
eq(
  (await setTicketStatus(ok(), { kind: "jira", key: "TB-1" }, gl, 'Done"\nurl = "https://evil.example')).ok,
  false,
  "a status with a quote or a line break is refused before any request",
);
eq(
  await setTicketStatus(async () => ({ code: 22, stdout: "", stderr: "403 Forbidden" }), { kind: "number", n: "7" }, gl, "closed"),
  { ok: false, error: "403 Forbidden" },
  "a failure says why",
);

// Linear: the state is found among the team's states first, then the comment, then the move; each failing step stops the rest.
const lin = { kind: "linear" as const, key: "IKE-77" };
const noEnv: Env = { jira: null, host: null };
const issueAnswer = JSON.stringify({
  data: {
    issue: {
      id: "u-1",
      url: "https://linear.app/x/IKE-77",
      state: { name: "In Progress", type: "started" },
      team: {
        states: {
          nodes: [
            { id: "s-todo", name: "Todo", type: "unstarted" },
            { id: "s-done", name: "Done", type: "completed" },
          ],
        },
      },
    },
  },
});
const linCalls: Request[] = [];
const linExec =
  (over: Record<string, string> = {}) =>
  async (r: Request) => {
    linCalls.push(r);
    const body = r.stdin ?? "";
    if (body.includes("commentCreate")) return { code: 0, stdout: over.comment ?? '{"data":{"commentCreate":{"success":true}}}', stderr: "" };
    if (body.includes("issueUpdate")) return { code: 0, stdout: over.move ?? '{"data":{"issueUpdate":{"success":true}}}', stderr: "" };
    return { code: 0, stdout: over.read ?? issueAnswer, stderr: "" };
  };
eq(
  parseTicket(lin, noEnv, issueAnswer),
  { key: "IKE-77", state: "In Progress", done: false, url: "https://linear.app/x/IKE-77" },
  "a Linear ticket is read from its states query",
);
eq(ticketRequest(lin, noEnv)?.secret, "linear:api", "Linear reads with the Linear key");
eq(
  closeDescribe(lin, noEnv, "Done", "ok", say),
  ["Linear IKE-77: thêm comment", "“ok”", "Linear IKE-77: chuyển sang “Done”"],
  "what closing a Linear issue does",
);
eq(statusDescribe(lin, noEnv, "Todo", say), ["Linear IKE-77: chuyển sang “Todo”"], "what setting a Linear state does");
eq(await closeTicket(linExec(), lin, noEnv, "MR merged", "done", say), { ok: true }, "Linear close");
eq(linCalls.length, 3, "read the states, comment, move");
eq(linCalls[1].stdin!.includes("MR merged") && linCalls[2].stdin!.includes("s-done"), true, "the comment text and the Done state travel");
linCalls.length = 0;
const missing = await closeTicket(linExec(), lin, noEnv, "x", "Shipped", say);
eq(missing.ok === false && missing.error.includes("Todo, Done"), true, "no such state lists the states");
eq(linCalls.length, 1, "nothing is written when the state does not exist");
linCalls.length = 0;
const refused = await closeTicket(linExec({ comment: '{"errors":[{"message":"no access"}]}' }), lin, noEnv, "x", "Done", say);
eq(refused, { ok: false, error: "no access" }, "a refused comment stops before the move");
eq(linCalls.length, 2, "no move after a failed comment");
eq(await setTicketStatus(linExec(), lin, noEnv, "Todo", say), { ok: true }, "Linear set status");
const bad = await setTicketStatus(linExec(), lin, noEnv, "Nope", say);
eq(bad.ok === false && bad.available?.join() === "Todo,Done", true, "an unknown state names the available ones");
eq((await setTicketStatus(linExec({ read: '{"data":{"issue":null}}' }), lin, noEnv, "Done", say)).ok, false, "an unreadable issue is an error");

console.log("tracker ok");
