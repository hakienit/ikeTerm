// Run: node --experimental-strip-types src/lib/ledger.check.ts
import { RATES, TOKEN_RATES, agentCommits, aiCost, sumTokens, agentGhPrs, agentGlabMrs, earnings, forgeOf } from "./ledger.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// git log --all --format=%H%x1f%B%x1e: only commits a Claude agent co-wrote count, each hash once
const log = [
  "a1\x1ffix: thing\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n",
  "b2\x1fhuman work\n",
  "c3\x1ffeat: more\n\nco-authored-by: claude <noreply@anthropic.com>\n",
  "a1\x1ffix: thing\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n",
  "d4\x1fmentions Claude in the subject only\n",
].join("\x1e");
eq(agentCommits(log), ["a1", "c3"], "agent commits by the co-author trailer, once each");
eq(agentCommits(""), [], "an empty log");

// gh pr list --json number,state,body: a PR whose body carries Claude Code's attribution line
const gh = JSON.stringify([
  { number: 1, state: "MERGED", body: "Fix\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)" },
  { number: 2, state: "OPEN", body: "Generated with [Claude Code](https://claude.com/claude-code)" },
  { number: 3, state: "MERGED", body: "written by hand" },
  { number: 4, state: "CLOSED", body: "🤖 Generated with [Claude Code]" },
]);
eq(
  agentGhPrs(gh),
  [
    { id: "1", merged: true },
    { id: "2", merged: false },
    { id: "4", merged: false },
  ],
  "agent PRs by body; closed counts as opened",
);
eq(agentGhPrs("not json"), [], "a failed fetch counts nothing");

// glab api merge_requests: the same rule on `description`
const glab = JSON.stringify([
  { iid: 7, state: "merged", description: "🤖 Generated with [Claude Code](https://claude.com/claude-code)" },
  { iid: 8, state: "opened", description: null },
]);
eq(agentGlabMrs(glab), [{ id: "7", merged: true }], "agent MRs by description");

// the money: each commit, each PR/MR opened, and again when it merges
const e = earnings({
  commits: ["a1", "c3"],
  prs: [
    { id: "1", merged: true },
    { id: "2", merged: false },
  ],
});
eq(e.total, 2 * RATES.commit + 2 * RATES.pr + RATES.merged, "total");
eq([e.commits, e.prs, e.merged], [2, 2, 1], "counts");

// AI cost: real tokens at the game's rates, cache writes as input; profit is revenue minus it
const t = sumTokens([
  { input: 1000, output: 2000, cacheCreate: 1000, cacheRead: 10000 },
  { input: 0, output: 1000, cacheCreate: 0, cacheRead: 0 },
]);
eq(t, { input: 1000, output: 3000, cacheCreate: 1000, cacheRead: 10000 }, "tokens summed");
eq(aiCost(t), 2 * TOKEN_RATES.input + 3 * TOKEN_RATES.output + 10 * TOKEN_RATES.cacheRead, "cost per 1,000 tokens");
const withCost = earnings({ commits: ["a1"], prs: [], tokens: t });
eq(withCost.profit, RATES.commit - aiCost(t), "profit");

// which tool reads a repo's PRs, from its origin URL
eq(forgeOf("git@github.com:me/x.git"), "github", "github ssh");
eq(forgeOf("https://gitlab.example.com/a/b.git"), "gitlab", "self-hosted gitlab");
eq(forgeOf("https://bitbucket.org/a/b"), null, "other hosts count commits only");
console.log("ledger ok");
