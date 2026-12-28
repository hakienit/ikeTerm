// Turning finished work into a skill: the prompt typed into a Claude tab, and the link between a job and the skill it
// produced. ikeTerm writes no skill: Claude proposes it, the user approves, Claude writes it, never into a repo.
// Pure code, no Tauri: src/lib/skillPrompt.check.ts runs it under node.
import type { Job, JobStage } from "./jobs.ts";
import { reported } from "./trace.ts";

type Say = (key: string, params?: Record<string, string | number>) => string;

/** Where the skill goes: ikeTerm's own library (its data folder), or the user's global `~/.claude/skills`. */
export type SkillPlace = "iketerm" | "global";
/** A skill the user confirmed came out of a job: its name as the Library lists it, and which library. */
export type JobSkill = { name: string; place: SkillPlace; at: number };

const CUT = 1200;
const line = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** What happened in a job, as lines for the prompt: the task, what each stage reported, and what went wrong on the way. */
function jobFacts(say: Say, job: Job, stages: JobStage[]): string[] {
  const out: string[] = [`${say("Việc")}: ${line(job.task, 300)}`];
  const done = stages.flatMap((s) =>
    ((s.result as { results?: { role?: string; summary?: string | null }[] } | undefined)?.results ?? [])
      .filter((r) => r.summary)
      .map((r) => `${s.name} / ${r.role}: ${line(String(r.summary), 160)}`),
  );
  let used = 0;
  for (const d of done) {
    if (used + d.length > CUT) break;
    out.push(`- ${d}`);
    used += d.length;
  }
  const stageName = (id?: string) => job.workflow.stages.find((s) => s.id === id)?.name ?? "";
  const bad = (job.incidents ?? []).map((i) => {
    switch (i.kind) {
      case "stage-failed":
        return say("giai đoạn “{stage}” chạy lỗi hoặc còn lỗi nặng", { stage: stageName(i.stage) });
      case "rejected":
        return say("tôi từ chối kết quả ở giai đoạn “{stage}”", { stage: stageName(i.stage) });
      case "live-failed":
        return say("test live không đạt");
      default:
        return say("ticket bị mở lại sau khi đóng");
    }
  });
  if (bad.length) out.push(`${say("Lỗi đã gặp")}: ${[...new Set(bad)].join("; ")}`);
  return out;
}

/**
 * The prompt for "turn this into a skill". Claude proposes first (name, when to use it, steps, what is left out) and stops;
 * only the user's agreement lets it write `SKILL.md`, and it writes it in `place`, never in the repo. Without a job, the
 * source is whatever the tab just did.
 */
export function skillPrompt(say: Say, p: { place: SkillPlace; iketermDir: string; job: Job | null; stages: JobStage[] }): string {
  const dir = p.place === "global" ? "~/.claude/skills" : p.iketermDir;
  const mr = p.job ? reported(p.job, p.stages).mr : undefined;
  const what = p.job
    ? say("Rút việc vừa làm (job {id}{ticket}{mr}) thành một skill dùng lại được. CHƯA ghi file.", {
        id: p.job.id,
        ticket: p.job.ticket ? `, ticket ${p.job.ticket}` : "",
        mr: mr ? `, MR !${mr}` : "",
      })
    : say("Rút việc vừa làm trong tab này thành một skill dùng lại được. CHƯA ghi file.");
  return [
    what,
    say("1. Đề xuất: tên (kebab-case), một dòng mô tả nói khi nào dùng, các bước, và những gì cố ý bỏ (bí mật, token, chi tiết riêng của việc này)."),
    say("2. Rồi DỪNG và chờ tôi duyệt. Chỉ khi tôi trả lời đồng ý mới ghi {dir}/<tên>/SKILL.md (có frontmatter name và description).", { dir }),
    say("3. Không ghi vào thư mục repo, không commit, không push."),
    ...(p.job ? [say("Nguồn:"), ...jobFacts(say, p.job, p.stages)] : []),
  ].join("\n");
}

/** Skill name -> ids of the jobs it came from, in one library. The Library labels a skill with them. */
export function skillSources(jobs: Job[], place: SkillPlace): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const j of jobs) for (const s of j.skills ?? []) if (s.place === place) out.set(s.name, [...(out.get(s.name) ?? []), j.id]);
  return out;
}

/** The job's skills with one more, once. */
export const withSkill = (job: Job, skill: JobSkill): Partial<Job> => ({
  skills: (job.skills ?? []).some((s) => s.name === skill.name && s.place === skill.place) ? job.skills : [...(job.skills ?? []), skill],
});
