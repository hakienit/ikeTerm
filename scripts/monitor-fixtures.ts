// Writes src/lib/monitor.fixtures.json from the templates of src/lib/monitor.ts (IKE-208). Run after changing a template:
//   node --experimental-strip-types scripts/monitor-fixtures.ts > src/lib/monitor.fixtures.json && npx prettier --write src/lib/monitor.fixtures.json
// then make src-tauri/src/host/monitor_parse.rs pass again.
import { template, type Monitor, type Change } from "../src/lib/monitor.ts";
type K = { kind: string; tool: string; params: Record<string, string>; jiraHost?: string };
const mon = (k: K) =>
  ({
    id: "m",
    name: "M",
    repo: "/r",
    kind: k.kind,
    tool: k.tool,
    params: k.params,
    everySec: 60,
    on: true,
    target: null,
    deliver: "auto",
    whenClosed: "hold",
    template: "",
  }) as unknown as Monitor;
const cfg = (k: K) => ({ jira: k.jiraHost ? { host: k.jiraHost, flavor: "cloud" as const, email: "a@b" } : null, sentry: null });
const itemCases: [string, K, unknown[]][] = [
  [
    "jira issues, with reporter and none",
    { kind: "issue", tool: "jira", params: {}, jiraHost: "x.atlassian.net" },
    [
      {
        issues: [
          { key: "DEMO-1", fields: { summary: "Login", status: { name: "To Do" }, reporter: { emailAddress: "a@x.com", displayName: "A" } } },
          { key: "DEMO-2", fields: { summary: "Crash" } },
        ],
      },
    ],
  ],
  [
    "linear assigned issues",
    { kind: "issue", tool: "linear", params: {} },
    [
      {
        data: {
          viewer: {
            assignedIssues: {
              nodes: [
                {
                  identifier: "IKE-5",
                  title: "Ship",
                  url: "https://linear.app/x/IKE-5",
                  state: { name: "In Progress", type: "started" },
                  assignee: { displayName: "Kien" },
                },
                { title: "no id" },
                { identifier: "IKE-6", title: "Docs", url: "", state: { name: "Todo" }, assignee: null },
              ],
            },
          },
        },
      },
    ],
  ],
  [
    "gitlab issues: labels sorted and notes",
    { kind: "issue", tool: "gitlab", params: {} },
    [
      [
        { iid: 7, title: "Bug", labels: ["b", "a"], web_url: "https://gl/7", user_notes_count: 3, author: { username: "ann" } },
        { iid: 8, title: "Plain", web_url: "https://gl/8" },
      ],
    ],
  ],
  [
    "gitlab review",
    { kind: "review", tool: "gitlab", params: {} },
    [[{ iid: 12, title: "Feature", web_url: "https://gl/mr/12", detailed_merge_status: "mergeable", user_notes_count: 1, author: { username: "bo" } }]],
  ],
  [
    "gitlab ci: mine, merged, the target branch",
    { kind: "ci", tool: "gitlab", params: { branch: "develop" } },
    [
      [
        { id: 101, ref: "feat", status: "failed", web_url: "https://gl/p/101", user: { username: "me" } },
        { id: 102, ref: "develop", status: "success", web_url: "https://gl/p/102" },
      ],
      [{ iid: 9, title: "Merged one", web_url: "https://gl/mr/9", author: { username: "me" } }],
      [{ id: 103, ref: "develop", status: "success", web_url: "https://gl/p/103" }],
    ],
  ],
  [
    "github issues: labels and comments",
    { kind: "issue", tool: "github", params: {} },
    [
      [
        { number: 4, title: "Bug", url: "https://gh/4", labels: [{ name: "z" }, { name: "bug" }], comments: [{}, {}], author: { login: "cat" } },
        { number: 5, title: "Bare", url: "https://gh/5" },
      ],
    ],
  ],
  [
    "github review",
    { kind: "review", tool: "github", params: {} },
    [
      [
        { number: 20, title: "Refactor", url: "https://gh/pr/20", reviewDecision: "REVIEW_REQUIRED", author: { login: "dan" } },
        { number: 21, title: "None", url: "https://gh/pr/21" },
      ],
    ],
  ],
  [
    "github ci: rollup, merged, runs",
    { kind: "ci", tool: "github", params: {} },
    [
      [
        { number: 30, title: "Red", url: "https://gh/pr/30", statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }] },
        { number: 31, title: "Wait", url: "https://gh/pr/31", statusCheckRollup: [{ status: "IN_PROGRESS" }] },
        { number: 32, title: "Green", url: "https://gh/pr/32", statusCheckRollup: [{ state: "SUCCESS" }, { conclusion: "SKIPPED" }] },
        { number: 33, title: "No checks", url: "https://gh/pr/33" },
      ],
      [{ number: 29, title: "Done", url: "https://gh/pr/29" }],
      [
        { databaseId: 900, status: "completed", conclusion: "success", displayTitle: "Deploy", url: "https://gh/r/900" },
        { databaseId: 901, status: "in_progress", conclusion: "", displayTitle: "Next", url: "https://gh/r/901" },
      ],
    ],
  ],
  [
    "sentry issues",
    { kind: "error", tool: "sentry", params: { project: "web" } },
    [
      [
        { id: "1", shortId: "WEB-1", title: "TypeError", permalink: "https://s/1", status: "unresolved", substatus: "regressed" },
        { id: "2", shortId: "", title: "No short", permalink: "https://s/2", status: "unresolved" },
      ],
    ],
  ],
  [
    "log lines: blank and repeated lines once",
    { kind: "local", tool: "shell", params: { file: "/var/log/a", pattern: "ERROR" } },
    ["ERROR one\r\n\nERROR two\nERROR one\n   \n"],
  ],
  ["health up", { kind: "local", tool: "shell", params: { mode: "health", url: "http://localhost:3000" } }, ["204"]],
  ["health down with no answer", { kind: "local", tool: "shell", params: { mode: "health", url: "http://localhost:3000" } }, [""]],
  [
    "custom items: no id is dropped, numbers become text",
    { kind: "custom", tool: "shell", params: { command: "x" } },
    [[{ id: 5, state: "open", title: "Five", url: "https://c/5", author: "eve" }, { id: "six", state: null }, { state: "no id" }, { id: "seven", title: "" }]],
  ],
  ["cron has no items", { kind: "cron", tool: "cron", params: { cron: "0 9 * * *" } }, []],
];
const raw = (k: K) => template(mon(k)).raw;
const items = itemCases.map(([name, k, outputs]) => ({
  name,
  monitor: k,
  outputs: outputs.map((o) => (raw(k) ? o : JSON.stringify(o))),
  items: JSON.parse(JSON.stringify(template(mon(k)).items(outputs, mon(k), cfg(k)))),
}));
const it = (id: string, state: string, title = id) => ({ id, state, title });
const changeCases: [string, K, Change][] = [
  ["jira new, not asked", { kind: "issue", tool: "jira", params: { events: "status" } }, { item: it("DEMO-1", "To Do", "DEMO-1 a"), from: null }],
  ["jira new, asked", { kind: "issue", tool: "jira", params: { events: "new,status" } }, { item: it("DEMO-1", "To Do", "DEMO-1 a"), from: null }],
  ["jira status", { kind: "issue", tool: "jira", params: { events: "status" } }, { item: it("DEMO-2", "Reopened", "DEMO-2 b"), from: "In QA" }],
  ["linear status not asked", { kind: "issue", tool: "linear", params: { events: "new" } }, { item: it("IKE-1", "Done", "IKE-1 x"), from: "Todo" }],
  ["gitlab issue labels", { kind: "issue", tool: "gitlab", params: { events: "status" } }, { item: it("#7", "a, b|3", "#7 Bug"), from: "a|3" }],
  ["gitlab issue labels emptied", { kind: "issue", tool: "gitlab", params: { events: "status" } }, { item: it("#7", "|3", "#7 Bug"), from: "a|3" }],
  ["gitlab issue comments", { kind: "issue", tool: "gitlab", params: { events: "comment" } }, { item: it("#7", "a|5", "#7 Bug"), from: "a|3" }],
  ["gitlab issue comments not asked", { kind: "issue", tool: "gitlab", params: { events: "status" } }, { item: it("#7", "a|5", "#7 Bug"), from: "a|3" }],
  ["github issue new", { kind: "issue", tool: "github", params: { events: "new" } }, { item: it("#4", "bug|0", "#4 Bug"), from: null }],
  ["github issue one comment", { kind: "issue", tool: "github", params: { events: "comment" } }, { item: it("#4", "bug|1", "#4 Bug"), from: "bug|0" }],
  ["gitlab review new", { kind: "review", tool: "gitlab", params: { events: "new" } }, { item: it("!12", "mergeable|1", "!12 F"), from: null }],
  ["gitlab review state", { kind: "review", tool: "gitlab", params: { events: "status" } }, { item: it("!12", "conflict|1", "!12 F"), from: "mergeable|1" }],
  [
    "gitlab review comments",
    { kind: "review", tool: "gitlab", params: { events: "comment" } },
    { item: it("!12", "mergeable|4", "!12 F"), from: "mergeable|1" },
  ],
  ["github review decision", { kind: "review", tool: "github", params: { events: "status" } }, { item: it("#20", "APPROVED", "#20 R"), from: "" }],
  [
    "gitlab ci pipeline failed",
    { kind: "ci", tool: "gitlab", params: { events: "fail" } },
    { item: it("p101", "failed", "Pipeline #101 (feat)"), from: "running" },
  ],
  [
    "gitlab ci pipeline passed, not asked",
    { kind: "ci", tool: "gitlab", params: { events: "fail" } },
    { item: it("p101", "success", "Pipeline #101 (feat)"), from: "running" },
  ],
  ["gitlab ci merged", { kind: "ci", tool: "gitlab", params: { events: "merged" } }, { item: it("m9", "merged", "!9 M"), from: null }],
  [
    "gitlab ci deployed",
    { kind: "ci", tool: "gitlab", params: { events: "deployed" } },
    { item: it("t103", "success", "Pipeline #103 trên develop"), from: "running" },
  ],
  ["github ci failure", { kind: "ci", tool: "github", params: { events: "fail,pass" } }, { item: it("p30", "failure", "#30 Red"), from: "pending" }],
  ["github ci run passed", { kind: "ci", tool: "github", params: { events: "deployed" } }, { item: it("t900", "success", "Deploy trên main"), from: null }],
  ["sentry new", { kind: "error", tool: "sentry", params: { events: "new" } }, { item: it("WEB-1", "new", "WEB-1 E"), from: null }],
  ["sentry regressed", { kind: "error", tool: "sentry", params: { events: "regressed" } }, { item: it("WEB-1", "regressed", "WEB-1 E"), from: "ongoing" }],
  ["sentry escalating", { kind: "error", tool: "sentry", params: { events: "escalating" } }, { item: it("WEB-1", "escalating", "WEB-1 E"), from: "ongoing" }],
  ["log new line", { kind: "local", tool: "shell", params: {} }, { item: it("ERROR x", "seen"), from: null }],
  ["health down", { kind: "local", tool: "shell", params: { mode: "health" } }, { item: it("health", "down 000", "http://h"), from: "up" }],
  ["health up again", { kind: "local", tool: "shell", params: { mode: "health" } }, { item: it("health", "up", "http://h"), from: "down 502" }],
  ["health still down", { kind: "local", tool: "shell", params: { mode: "health" } }, { item: it("health", "down 503", "http://h"), from: "down 502" }],
  ["custom changed", { kind: "custom", tool: "shell", params: {} }, { item: it("a", "done", "A"), from: "open" }],
  ["custom new with a state", { kind: "custom", tool: "shell", params: {} }, { item: it("a", "open", "A"), from: null }],
  ["custom new, no state", { kind: "custom", tool: "shell", params: {} }, { item: it("a", "", "A"), from: null }],
];
const changes = changeCases.map(([name, k, change]) => ({
  name,
  monitor: k,
  change,
  wants: template(mon(k)).wants(change, mon(k)),
  describe: template(mon(k)).describe(change),
}));
console.log(
  JSON.stringify(
    { "//": "Generated from src/lib/monitor.ts; both monitor.check.ts and src-tauri/src/host/monitor_parse.rs check against it (IKE-208).", items, changes },
    null,
    1,
  ),
);
