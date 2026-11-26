import { invoke } from "@tauri-apps/api/core";
import { refKey, type SkillRef, type SkillText } from "@/lib/roleSkills";

/** Skills read from their files, by `scope:name`, and the ones that could not be read (deleted, or the file is gone). */
export type ReadSkills = { texts: Map<string, SkillText>; missing: SkillRef[] };

/** Reads each skill from where it lives, now. A repo's skills are looked up in `repo`. */
export async function readSkills(repo: string, refs: SkillRef[]): Promise<ReadSkills> {
  const unique = [...new Map(refs.map((r) => [refKey(r), r])).values()];
  const texts = new Map<string, SkillText>();
  const missing: SkillRef[] = [];
  await Promise.all(
    unique.map(async (r) => {
      const found = await invoke<{ name: string; text: string } | null>("skill_body", {
        scope: r.scope,
        repo: r.scope === "repo" ? repo : null,
        name: r.name,
      }).catch(() => null);
      if (found) texts.set(refKey(r), { name: r.name, scope: r.scope, text: found.text });
      else missing.push(r);
    }),
  );
  return { texts, missing };
}

/** The skills of each role, in the order the role lists them, from what was read. */
export const skillsOf =
  (read: ReadSkills, refsOf: (roleId: string) => SkillRef[]) =>
  (roleId: string): SkillText[] =>
    refsOf(roleId).flatMap((r) => read.texts.get(refKey(r)) ?? []);
