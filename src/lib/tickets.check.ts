// Run: node --experimental-strip-types src/lib/tickets.check.ts
import { adfText, assignKey, uniqueName, detailRequest, listRequest, parseDetail, parseList, taskText, ticketBranch, MAX_BODY } from "./tickets.ts";
import type { Env } from "./tracker.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const jira = { host: "acme.atlassian.net", flavor: "cloud" as const, email: "a@b.c" };
const gh: Env = { jira: null, host: "github" };
const gl: Env = { jira, host: "gitlab" };

// lists: programs and arguments; the scope picks the filter; no tool, no request
eq(
  listRequest("github", gh, "assigned")?.argv,
  ["gh", "issue", "list", "--state", "open", "--limit", "50", "--assignee", "@me", "--json", "number,title,url,labels,state,assignees,updatedAt"],
  "gh assigned",
);
eq(listRequest("github", gh, "created")?.argv.slice(7, 9), ["--author", "@me"], "gh created");
eq(listRequest("github", gh, "open")?.argv.includes("--assignee"), false, "gh all open");
eq(listRequest("gitlab", gl, "assigned")?.argv[2], "projects/:fullpath/issues?scope=assigned_to_me&state=opened&per_page=50&page=1", "glab assigned");
eq(listRequest("gitlab", gl, "open")?.argv[2].includes("scope=all"), true, "glab all");
eq(
  [listRequest("github", gl, "assigned"), listRequest("gitlab", gh, "assigned"), listRequest("jira", gh, "assigned")],
  [null, null, null],
  "no tool for this repo",
);
const j = listRequest("jira", gl, "assigned")!;
eq(
  [j.argv, j.secret, j.stdin!.includes("/rest/api/3/search/jql?jql=assignee%20%3D%20currentUser()")],
  [["curl", "-K", "-"], "jira:acme.atlassian.net", true],
  "jira goes through curl with the keychain token",
);
eq(listRequest("jira", { jira: { ...jira, flavor: "server" }, host: null }, "open")!.stdin!.includes("/rest/api/2/search?"), true, "jira server uses v2");

// answers
eq(
  parseList(
    "github",
    gh,
    JSON.stringify([{ number: 12, title: "Crash", url: "https://github.com/o/r/issues/12", state: "OPEN", labels: [{ name: "bug" }] }, { nope: 1 }]),
    "/r/app",
  ),
  [{ key: "#12", title: "Crash", url: "https://github.com/o/r/issues/12", state: "open", source: "github", repo: "/r/app", labels: ["bug"] }],
  "gh list",
);
eq(
  parseList("gitlab", gl, JSON.stringify([{ iid: 88, title: "Date", web_url: "https://gl/i/88", state: "opened", labels: ["p2"] }]), "/r/demo")[0],
  { key: "#88", title: "Date", url: "https://gl/i/88", state: "opened", source: "gitlab", repo: "/r/demo", labels: ["p2"] },
  "glab list",
);
eq(
  parseList("jira", gl, JSON.stringify({ issues: [{ key: "TB-214", fields: { summary: "CSV", status: { name: "In Progress" }, labels: ["web"] } }] }), null)[0],
  { key: "TB-214", title: "CSV", url: "https://acme.atlassian.net/browse/TB-214", state: "In Progress", source: "jira", repo: null, labels: ["web"] },
  "jira list",
);
eq([parseList("github", gh, "not json", null), parseList("jira", gh, "{}", null), parseList("gitlab", gl, "{}", null)], [[], [], []], "garbage gives nothing");

// one ticket
eq(detailRequest({ source: "github", key: "#12" }, gh)?.argv, ["gh", "issue", "view", "12", "--json", "number,title,url,body"], "gh detail");
eq(detailRequest({ source: "gitlab", key: "#88" }, gl)?.argv[2], "projects/:fullpath/issues/88", "glab detail");
eq(detailRequest({ source: "jira", key: "TB-214" }, gl)?.stdin?.includes("/issue/TB-214?fields=summary,description"), true, "jira detail");
eq(
  [
    detailRequest({ source: "github", key: "#12; ls" }, gh),
    detailRequest({ source: "jira", key: 'tb-1" injected' }, gl),
    detailRequest({ source: "jira", key: "TB-1" }, gh),
  ],
  [null, null, null],
  "a key that is not a ticket key makes no request",
);
eq(
  parseDetail("github", gh, JSON.stringify({ title: "Crash", url: "u", body: " Steps\n1. open " }), "#12"),
  { title: "Crash", body: "Steps\n1. open", url: "u" },
  "gh body",
);
const adf = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Export orders " },
        { type: "text", text: "to CSV" },
      ],
    },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "keep filters" }] }] }] },
  ],
};
eq(adfText(adf).trim(), "Export orders to CSV\n- keep filters", "an Atlassian document as plain text");
eq(
  parseDetail("jira", gl, JSON.stringify({ fields: { summary: "CSV", description: adf } }), "TB-214")?.body,
  "Export orders to CSV\n- keep filters",
  "jira cloud description",
);
eq(
  parseDetail("jira", gl, JSON.stringify({ fields: { summary: "CSV", description: "plain v2 text" } }), "TB-214")?.body,
  "plain v2 text",
  "jira server description",
);
eq(parseDetail("github", gh, "nope", "#1"), null, "garbage");

// the task text and the branch name
eq(taskText({ key: "TB-214", title: "Add CSV", url: "https://j/TB-214" }, "Keep filters."), "Add CSV (TB-214)\nhttps://j/TB-214\n\nKeep filters.", "task text");
eq(taskText({ key: "#1", title: "T", url: "u" }, "").includes("\n\n"), false, "no description, no blank block");
eq(
  taskText({ key: "#1", title: "T", url: "u" }, "x".repeat(MAX_BODY + 10)).endsWith("[cut: 10 more characters]"),
  true,
  "a long description is cut and says so",
);
eq(
  [ticketBranch("TB-214", "Thêm nút xuất CSV cho bảng đơn hàng"), ticketBranch("#12", "Crash khi tải file lớn!"), ticketBranch("TB-9", "")],
  ["tb-214-them-nut-xuat-csv-cho", "issue-12-crash-khi-tai-file-lon", "tb-9"],
  "branch names are ASCII with dashes",
);
eq(ticketBranch("TB-1", "a".repeat(80)).length <= 48, true, "branch names are short");
eq(/^[a-z0-9-]+$/.test(ticketBranch("X-1", "--upload-pack=/x $(id)")), true, "nothing else gets into a branch name");
eq(assignKey("/r/app", "TB-214"), "/r/app|TB-214", "assignment key");
eq(
  [uniqueName("tb-1", []), uniqueName("tb-1", ["tb-1"]), uniqueName("tb-1", ["tb-1", "tb-1-2", "x"])],
  ["tb-1", "tb-1-2", "tb-1-3"],
  "a name that is taken gets a number",
);
eq(
  parseList(
    "github",
    gh,
    JSON.stringify([{ number: 5, title: "T", url: "u", state: "OPEN", labels: [], assignees: [{ login: "ike" }], updatedAt: "2026-11-30T01:00:00Z" }]),
    "/r",
  )[0],
  { key: "#5", title: "T", url: "u", state: "open", source: "github", repo: "/r", labels: [], assignee: "ike", updated: "2026-11-30T01:00:00Z" },
  "assignee and update time when known",
);
eq(
  parseList(
    "jira",
    gl,
    JSON.stringify({
      issues: [
        { key: "A-1", fields: { summary: "S", status: { name: "To Do" }, assignee: { displayName: "Ike Ha" }, updated: "2026-11-30T02:00:00.000+0700" } },
      ],
    }),
    null,
  )[0].assignee,
  "Ike Ha",
  "jira assignee",
);
// pages
import { jiraNext } from "./tickets.ts";
eq(listRequest("github", gh, "open", { n: 2 })?.argv.slice(5, 7), ["--limit", "150"], "gh asks for everything up to the page");
eq(listRequest("gitlab", gl, "open", { n: 1 })?.argv[2].endsWith("per_page=50&page=2"), true, "glab page 2");
eq(listRequest("jira", gl, "open", { n: 1, token: "abc=" })!.stdin!.includes("&nextPageToken=abc%3D"), true, "jira cloud token");
eq(listRequest("jira", { jira: { ...jira, flavor: "server" }, host: null }, "open", { n: 2 })!.stdin!.includes("&startAt=100"), true, "jira server startAt");
eq(
  [
    jiraNext('{"nextPageToken":"t","isLast":false}', { n: 0 }),
    jiraNext('{"nextPageToken":"t","isLast":true}', { n: 0 }),
    jiraNext('{"total":120}', { n: 1 }),
    jiraNext('{"total":120}', { n: 2 }),
    jiraNext("x", { n: 0 }),
  ],
  [{ n: 1, token: "t" }, null, { n: 2 }, null, null],
  "what follows a jira page",
);
console.log("tickets ok");
