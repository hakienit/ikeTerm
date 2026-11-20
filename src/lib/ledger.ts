// The Office's game money (docs/gdd/iketerm-office-fit.md): virtual revenue earned by what the agents really did.
// A commit counts when a Claude agent co-wrote it (Claude Code's `Co-Authored-By: Claude` trailer). A PR or MR counts
// when its body carries Claude Code's "Generated with [Claude Code]" line, once when opened and again when merged.
// Nothing is stored: the ledger is read again from git and the forge, so it can never disagree with them.

/** Virtual money per event. Not real money. */
export const RATES = { commit: 1_000, pr: 5_000, merged: 10_000 };

/**
 * The game's AI cost: virtual money per 1,000 real tokens the agents used (Claude Code transcripts, the Usage view).
 * A game rule, not a price list: the tokens are real, the money is not.
 */
export const TOKEN_RATES = { output: 15, input: 3, cacheRead: 0.3 };

export type AgentPr = { id: string; merged: boolean };
export type Tokens = { input: number; output: number; cacheCreate: number; cacheRead: number };
export type Earnings = { total: number; commits: number; prs: number; merged: number; cost: number; profit: number; tokens: Tokens };

const TRAILER = /^co-authored-by:\s*claude\b/im;
const MARK = "Generated with [Claude Code]";

/** Hashes of agent commits in `git log --format=%H%x1f%B%x1e` output, each once. */
export function agentCommits(log: string): string[] {
  const seen = new Set<string>();
  for (const rec of log.split("\x1e")) {
    const [hash, body = ""] = rec.replace(/^\s+/, "").split("\x1f");
    if (hash && TRAILER.test(body)) seen.add(hash);
  }
  return [...seen];
}

const parse = (json: string): unknown[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Agent PRs in `gh pr list --json number,state,body` output. */
export function agentGhPrs(json: string): AgentPr[] {
  return (parse(json) as { number: number; state: string; body?: string | null }[])
    .filter((p) => p.body?.includes(MARK))
    .map((p) => ({ id: String(p.number), merged: p.state === "MERGED" }));
}

/** Agent MRs in `glab api projects/:fullpath/merge_requests` output. */
export function agentGlabMrs(json: string): AgentPr[] {
  return (parse(json) as { iid: number; state: string; description?: string | null }[])
    .filter((m) => m.description?.includes(MARK))
    .map((m) => ({ id: String(m.iid), merged: m.state === "merged" }));
}

const NO_TOKENS: Tokens = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };

/** Virtual AI cost of `t` tokens; cache writes count as input. */
export function aiCost(t: Tokens): number {
  return Math.round(((t.input + t.cacheCreate) * TOKEN_RATES.input + t.output * TOKEN_RATES.output + t.cacheRead * TOKEN_RATES.cacheRead) / 1000);
}

/** Sums usage rows' tokens. */
export function sumTokens(rows: Tokens[]): Tokens {
  return rows.reduce(
    (a, r) => ({ input: a.input + r.input, output: a.output + r.output, cacheCreate: a.cacheCreate + r.cacheCreate, cacheRead: a.cacheRead + r.cacheRead }),
    NO_TOKENS,
  );
}

export function earnings({ commits, prs, tokens = NO_TOKENS }: { commits: string[]; prs: AgentPr[]; tokens?: Tokens }): Earnings {
  const merged = prs.filter((p) => p.merged).length,
    total = commits.length * RATES.commit + prs.length * RATES.pr + merged * RATES.merged,
    cost = aiCost(tokens);
  return { total, commits: commits.length, prs: prs.length, merged, cost, profit: total - cost, tokens };
}

/** The forge whose CLI lists a repo's PRs or MRs, from its origin URL; null when neither (commits still count). */
export function forgeOf(origin: string): "github" | "gitlab" | null {
  return /github\.com/i.test(origin) ? "github" : /gitlab/i.test(origin) ? "gitlab" : null;
}
