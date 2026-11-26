// Skills assigned to a role, and how they reach an agent: the text of each skill is put into the prompt of the step that
// runs the role (as a stage script, a manual stage's prompt, or a brief for a repo's lead). Nothing is loaded by Claude
// Code and nothing is written into a repo or `~/.claude`.
// Pure code, no Tauri: src/lib/roleSkills.check.ts runs it under node.
import type { Framework } from "./framework.ts";

export type SkillScope = "iketerm" | "global" | "repo";
export type SkillRef = { scope: SkillScope; name: string };
/** A skill read from its file: what goes into a prompt. */
export type SkillText = { name: string; scope: SkillScope; text: string };

export const MAX_SKILL = 6000;
export const MAX_STEP = 12000;
export const refKey = (r: SkillRef) => `${r.scope}:${r.name}`;

/** The skills a role carries in a repo: its own (ikeTerm's library, global), then the repo's own skills for it. */
export function skillRefsFor(fw: Pick<Framework, "roles" | "repoSkills">, repo: string, roleId: string): SkillRef[] {
  const own = (fw.roles.find((r) => r.id === roleId)?.skills ?? []).map((s) => ({ scope: s.scope, name: s.name }));
  const mine = (fw.repoSkills?.[repo]?.[roleId] ?? []).map((name) => ({ scope: "repo" as const, name }));
  const seen = new Set<string>();
  return [...own, ...mine].filter((r) => !seen.has(refKey(r)) && !!seen.add(refKey(r)));
}

/**
 * The skills of a step as one block of text. A skill longer than MAX_SKILL is cut and says so; once the block would pass
 * MAX_STEP the remaining skills are left out and named in `left`. `cut` names the skills that were shortened.
 */
export function embedSkills(skills: SkillText[]): { text: string; cut: string[]; left: string[] } {
  const parts: string[] = [];
  const cut: string[] = [];
  const left: string[] = [];
  let used = 0;
  for (const s of skills) {
    const body = s.text.trim();
    const shown = body.length > MAX_SKILL ? `${body.slice(0, MAX_SKILL)}\n[cut: ${body.length - MAX_SKILL} more characters not shown]` : body;
    const block = `### ${s.name} (${s.scope})\n${shown}`;
    if (used + block.length > MAX_STEP) {
      left.push(s.name);
      continue;
    }
    if (body.length > MAX_SKILL) cut.push(s.name);
    parts.push(block);
    used += block.length;
  }
  if (left.length) parts.push(`[not shown, too long for one step: ${left.join(", ")}]`);
  return { text: parts.join("\n\n"), cut, left };
}
