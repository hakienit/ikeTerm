// Run: node --experimental-strip-types src/lib/integrationsAdmin.check.ts
import {
  adminCommand,
  detailsSummary,
  filterAvailable,
  parseDetails,
  parseMarketplaces,
  parsePluginList,
  parseResult,
  pluginArgs,
  marketplaceArgs,
} from "./integrationsAdmin.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// Writes carry `--scope user`, which Rust requires; the shown text is exactly what runs.
eq(pluginArgs("install", "a@b"), ["plugin", "install", "--scope", "user", "a@b", "--json"], "install");
eq(
  pluginArgs("install", "a@b", ["--accept-command", "f00d"]),
  ["plugin", "install", "--scope", "user", "a@b", "--json", "--accept-command", "f00d"],
  "install accepting a command",
);
eq(pluginArgs("uninstall", "a@b", ["--keep-data"]), ["plugin", "uninstall", "--scope", "user", "a@b", "--json", "--keep-data"], "uninstall keeping data");
eq(pluginArgs("disable", "a@b"), ["plugin", "disable", "--scope", "user", "a@b", "--json"], "disable");
eq(marketplaceArgs("add", "owner/repo"), ["plugin", "marketplace", "add", "--scope", "user", "owner/repo", "--json"], "marketplace add");
eq(marketplaceArgs("update"), ["plugin", "marketplace", "update", "--json"], "update every marketplace");
eq(marketplaceArgs("update", "m"), ["plugin", "marketplace", "update", "m", "--json"], "marketplace update takes no scope");
eq(adminCommand(marketplaceArgs("add", "https://x.y/a b")), 'claude plugin marketplace add --scope user "https://x.y/a b" --json', "shown command");

const list = parsePluginList(
  JSON.stringify({
    installed: [{ id: "ponytail@ponytail", version: "4.10.0", scope: "user", enabled: true, installPath: "/p" }],
    available: [
      { pluginId: "a@m1", name: "a", description: "Alpha tool", marketplaceName: "m1", installCount: 5 },
      { pluginId: "b@m2", name: "b", description: "Beta", marketplaceName: "m2", installCount: null },
      { pluginId: "c@m1", name: "c", description: "Gamma alpha", marketplaceName: "m1", installCount: 90 },
    ],
  }),
);
eq(list.installed, [{ id: "ponytail@ponytail", name: "ponytail", marketplace: "ponytail", version: "4.10.0", enabled: true, scope: "user" }], "installed");
eq(
  list.available.map((p) => p.id),
  ["c@m1", "a@m1", "b@m2"],
  "available sorted by installs, missing count last",
);
eq(
  filterAvailable(list.available, "ALPHA", "").map((p) => p.id),
  ["c@m1", "a@m1"],
  "search name and description, any case",
);
eq(
  filterAvailable(list.available, "", "m2").map((p) => p.id),
  ["b@m2"],
  "filter by marketplace",
);
eq(filterAvailable(list.available, "", "", 1).length, 1, "limit");
eq(parsePluginList("not json"), { installed: [], available: [] }, "bad json");

eq(
  parseMarketplaces(
    JSON.stringify([
      { name: "ponytail", source: "github", repo: "D/ponytail", installLocation: "/x" },
      { name: "local", source: "directory", path: "/d" },
    ]),
  ),
  [
    { name: "ponytail", source: "D/ponytail" },
    { name: "local", source: "/d" },
  ],
  "marketplaces",
);

const details = `ponytail 4.10.0
  Description: Forces the laziest solution that works.
  Source: ponytail@ponytail

Component inventory
  Skills (6)   ponytail, ponytail-audit, ponytail-debt, ponytail-gain, ponytail-help, ponytail-review
  Agents (0)
  Hooks (3)    SessionStart, SubagentStart, UserPromptSubmit (harness-only — no model context cost)
  MCP servers (0)
  LSP servers (1) rust-analyzer (no model context cost)

Projected token cost
  Always-on:  ~1.2k  tok  added to every session
`;
eq(
  parseDetails(details),
  {
    name: "ponytail",
    version: "4.10.0",
    description: "Forces the laziest solution that works.",
    source: "ponytail@ponytail",
    skills: 6,
    agents: 0,
    hooks: 3,
    mcp: 0,
    lsp: 1,
    alwaysOnTokens: 1200,
  },
  "details",
);
eq(parseDetails("Plugin not found"), null, "unreadable details fall back to raw text");
eq(
  detailsSummary({ name: "p", version: "1", description: "", source: "", skills: 6, agents: 0, hooks: 3, mcp: 1, lsp: 0, alwaysOnTokens: 1234 }),
  ["6 skill", "3 hook", "1 MCP", "~1.2k token"],
  "summary skips zero counts",
);
eq(
  detailsSummary({ name: "p", version: "1", description: "", source: "", skills: 0, agents: 1, hooks: 0, mcp: 0, lsp: 1, alwaysOnTokens: 0 }),
  ["1 agent", "1 LSP"],
  "no token cost shown at zero",
);

// `--json` prints one result line, maybe after other output.
const needs = parseResult(
  'Fetching…\n{"command":"install","outcome":"failed","plugin":"x@m","message":"needs approval","failureCode":"command_needs_acceptance","shownCommand":{"kind":"command","pluginId":"x@m","command":"npm i -g x","sha256":"ab12"}}',
);
eq(needs?.outcome, "failed", "outcome");
eq(needs?.shownCommand, { command: "npm i -g x", archiveUrl: "", sha256: "ab12" }, "command to accept");
eq(parseResult('{"outcome":"installed"}')?.shownCommand, null, "nothing to accept");
eq(
  parseResult('{"outcome":"failed","shownCommand":{"command":["sh","-c","x y"],"archiveUrl":"https://a/b.tgz","sha256":"cd"}}')?.shownCommand,
  { command: 'sh -c "x y"', archiveUrl: "https://a/b.tgz", sha256: "cd" },
  "argv command",
);
eq(parseResult("plain text"), null, "no json line");
console.log("integrationsAdmin ok");
