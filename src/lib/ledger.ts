// The Office's game money (docs/gdd/iketerm-office-fit.md): virtual revenue earned by what the agents really did.
// A commit counts when a Claude agent co-wrote it (Claude Code's `Co-Authored-By: Claude` trailer). A PR or MR counts
// when its body carries Claude Code's "Generated with [Claude Code]" line, once when opened and again when merged.
// Nothing is stored: the ledger is read again from git and the forge, so it can never disagree with them.

/** Virtual money per event. Not real money. */
export const RATES = { commit: 1_000, pr: 5_000, merged: 10_000 };

export type AgentPr = { id: string; merged: boolean };
export type Earnings = { total: number; commits: number; prs: number; merged: number };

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

export function earnings({ commits, prs }: { commits: string[]; prs: AgentPr[] }): Earnings {
  const merged = prs.filter((p) => p.merged).length;
  return {
    total: commits.length * RATES.commit + prs.length * RATES.pr + merged * RATES.merged,
    commits: commits.length,
    prs: prs.length,
    merged,
  };
}

/** The forge whose CLI lists a repo's PRs or MRs, from its origin URL; null when neither (commits still count). */
export function forgeOf(origin: string): "github" | "gitlab" | null {
  return /github\.com/i.test(origin) ? "github" : /gitlab/i.test(origin) ? "gitlab" : null;
}
