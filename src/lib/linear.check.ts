// Run: node --experimental-strip-types src/lib/linear.check.ts
import {
  linearDetailRequest,
  linearError,
  linearCommentRequest,
  linearListRequest,
  linearNext,
  linearMoveRequest,
  linearSecret,
  linearStatesRequest,
  linearWriteOk,
  linearViewerRequest,
  parseLinearDetail,
  parseLinearIssues,
  parseLinearStates,
  parseLinearViewer,
  pickLinearState,
} from "./linear.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// a request is a curl config on stdin with the key as a placeholder, never in the arguments
const list = linearListRequest("assigned");
eq(list.argv, ["curl", "-K", "-"], "curl reads its config from stdin");
eq(list.secret, linearSecret, "the key comes from the keychain");
const cfg = list.stdin!;
eq(cfg.includes('header = "Authorization: {{secret}}"') && cfg.includes('request = "POST"'), true, "POST with the key placeholder");
eq(cfg.split("\n").filter((l) => l.startsWith("data = ")).length, 1, "the body is one line");
eq(cfg.includes("assignedIssues") && !cfg.includes("createdIssues"), true, "the assigned list asks for assigned issues");
eq(linearListRequest("created").stdin!.includes("createdIssues"), true, "created");
eq(/issues\(first: 50/.test(linearListRequest("open").stdin!), true, "open asks every issue");
eq(cfg.includes("completed") && cfg.includes("canceled"), true, "done and canceled issues are left out");
// the body is JSON inside a quoted curl value: it unquotes back to the query we sent
const data = /^data = "(.*)"$/m.exec(cfg)![1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
eq(JSON.parse(data).variables.filter.state.type.nin, ["completed", "canceled"], "the filter travels as data");
// a title with quotes cannot break out of the line
const evil = linearDetailRequest("IKE-1")!;
eq(evil.stdin!.split("\n").length, 10, "one value per line");
eq(linearDetailRequest('IKE-1"; url = "evil'), null, "a key that is not a key makes no request");
eq(linearDetailRequest("IKE-77")!.stdin!.includes('\\"id\\":\\"IKE-77\\"'), true, "the key is a variable");
eq(linearViewerRequest().stdin!.includes("viewer"), true, "viewer request");

// issues
const answer = JSON.stringify({
  data: {
    viewer: {
      assignedIssues: {
        nodes: [
          {
            identifier: "IKE-77",
            title: "Fix the tool",
            url: "https://linear.app/x/issue/IKE-77",
            updatedAt: "2026-12-01T01:00:00Z",
            state: { name: "In Progress", type: "started" },
            assignee: { name: "ikeha", displayName: "Ike Ha" },
            labels: { nodes: [{ name: "bug" }, { name: "qa" }] },
          },
          { identifier: "IKE-78", title: "No assignee", state: { name: "Todo", type: "unstarted" } },
          { title: "no identifier is dropped" },
        ],
      },
    },
  },
});
eq(
  parseLinearIssues(answer).map((i) => [i.key, i.state, i.assignee, i.labels]),
  [
    ["IKE-77", "In Progress", "Ike Ha", ["bug", "qa"]],
    ["IKE-78", "Todo", "", []],
  ],
  "issues read",
);
eq(parseLinearIssues("not json"), [], "not json gives no issues");
eq(parseLinearIssues('{"data":{"viewer":null}}'), [], "a missing list gives no issues");
eq(parseLinearIssues(JSON.stringify({ data: { issues: { nodes: [{ identifier: "A-1", title: "t" }] } } })).length, 1, "the open list reads from `issues`");
// paging: a cursor in, a cursor out
eq(linearNext('{"data":{"viewer":{"assignedIssues":{"nodes":[],"pageInfo":{"hasNextPage":true,"endCursor":"abc"}}}}}'), "abc", "the next cursor");
eq(linearNext('{"data":{"issues":{"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":"abc"}}}}'), null, "the last page has none");
eq(linearNext("not json"), null, "no cursor from a bad answer");
eq(
  JSON.parse(/^data = "(.*)"$/m.exec(linearListRequest("assigned", "abc").stdin!)![1].replace(/\\"/g, '"').replace(/\\\\/g, "\\")).variables.after,
  "abc",
  "the cursor travels as a variable",
);
// errors
eq(linearError('{"errors":[{"message":"Authentication required"}]}'), "Authentication required", "an error answer");
eq(linearError(answer), null, "a good answer is no error");
eq(linearError("<html>"), null, "not json is not a Linear error");
// viewer and detail
eq(parseLinearViewer('{"data":{"viewer":{"name":"ikeha","displayName":"Ike Ha","email":"x@y"}}}'), "Ike Ha", "the viewer's name");
eq(parseLinearViewer('{"data":{"viewer":null}}'), null, "no viewer");
eq(parseLinearDetail('{"data":{"issue":{"title":"T","description":" body \\n","url":"u"}}}'), { title: "T", body: "body", url: "u" }, "detail");
eq(parseLinearDetail('{"data":{"issue":null}}'), null, "no issue");
// writing: the states of the issue's team, the choice by name, and the two mutations
eq(linearStatesRequest('IKE-1"; x'), null, "a key that is not a key makes no request");
const states = parseLinearStates(
  JSON.stringify({
    data: {
      issue: {
        id: "uuid-1",
        url: "u",
        state: { name: "Todo", type: "unstarted" },
        team: {
          states: {
            nodes: [
              { id: "s1", name: "Todo", type: "unstarted" },
              { id: "s2", name: "Done", type: "completed" },
              { id: "s3", name: "In Review", type: "started" },
              { name: "no id" },
            ],
          },
        },
      },
    },
  }),
)!;
eq([states.id, states.state, states.states.length], ["uuid-1", "Todo", 3], "states of the team, one without an id dropped");
eq(parseLinearStates('{"data":{"issue":null}}'), null, "no issue");
eq(pickLinearState(states.states, " done ")?.id, "s2", "a state by name, any case");
eq(pickLinearState(states.states, "Shipped"), null, "no such state");
const move = linearMoveRequest("uuid-1", "s2");
eq(move.stdin!.includes("issueUpdate") && move.stdin!.includes("uuid-1") && move.stdin!.includes("s2"), true, "move request");
eq(linearCommentRequest("uuid-1", 'He said "hi"\nline 2').stdin!.split("\n").length, 10, "a comment with quotes and a line break stays one config value");
eq(linearWriteOk('{"data":{"issueUpdate":{"success":true}}}', "issueUpdate"), true, "write ok");
eq(linearWriteOk('{"data":{"issueUpdate":{"success":false}}}', "issueUpdate"), false, "write refused");
eq(linearWriteOk('{"errors":[{"message":"x"}]}', "commentCreate"), false, "error answer is not ok");
console.log("linear ok");
