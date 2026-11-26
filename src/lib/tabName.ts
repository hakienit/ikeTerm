import type { AgentInfo, ShellInfo, Tab } from "@/types";

const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * What a tab is called before duplicates are told apart.
 * A name the user typed wins. A Claude tab is named after its task (the topic Claude Code sets, then the session name).
 * A Shell tab is named after its folder, plus the command it runs now.
 */
export function autoName(t: Tab, agent: AgentInfo | undefined, shell: ShellInfo | undefined): string {
  const manual = t.name?.trim();
  if (manual) return manual;
  if (t.attach) return t.title;
  if (t.command.length > 0) return t.topic || agent?.name || t.title;
  const place = shell?.cwd ?? t.cwd ?? t.repo;
  const dir = place ? (place === "~" ? place : basename(place)) : t.title;
  return shell?.command ? `${dir} · ${shell.command}` : dir;
}

/** The tabs with `title` replaced by their display name. In one repo the later tab of a name becomes "name (2)", by creation order (`seq`), not by position. */
export function withLabels(tabs: Tab[], agents: Record<string, AgentInfo>, shells: Record<string, ShellInfo>): Tab[] {
  const names = tabs.map((t) => autoName(t, agents[t.id], shells[t.id]));
  const order = tabs.map((_, i) => i).sort((a, b) => (tabs[a].seq ?? a) - (tabs[b].seq ?? b));
  const seen = new Map<string, number>();
  const numbered: string[] = [];
  for (const i of order) {
    const key = `${tabs[i].repo}\0${names[i]}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    numbered[i] = n === 1 ? names[i] : `${names[i]} (${n})`;
  }
  return tabs.map((t, i) => ({ ...t, title: numbered[i] }));
}
