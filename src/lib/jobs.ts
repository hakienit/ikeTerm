import type { FrameworkWorkflow, Role, Stage } from "./framework.ts";
import { stageName } from "./stageScript.ts";
import type { JobTrace } from "./trace.ts";
import { embedSkills, type SkillRef, type SkillText } from "./roleSkills.ts";

type Say = (key: string, params?: Record<string, string | number>) => string;

/**
 * One run of an ikeTerm workflow: the workflow and roles as they were when it began (editing a workflow later does not
 * change a job under way), the words the user gave, and what the user decided. How far each stage got is not stored: it
 * is read from Claude Code's own run records, found by the run's name (`ike-<job>-<n>`).
 */
export type Job = {
  id: string;
  workflow: FrameworkWorkflow;
  /** The roles the workflow uses, as they were. */
  roles: Role[];
  /** The repo agent bound to a role when the job began; absent or null: the role runs on its own instruction. */
  agents: Record<string, string | null>;
  repo: string;
  /** The worktree or folder of the tab the job runs in: how the job finds its tab. */
  cwd: string | null;
  /** The `seq` of the tab the job was started in; absent: a tab made for the job in its own worktree, found by folder. */
  tabSeq?: number;
  task: string;
  ticket: string;
  createdAt: number;
  /** Stages whose gate the user approved without starting the next stage (the next one is a manual stage). */
  approved: string[];
  /** Manual stages the user marked done. */
  manualDone: string[];
  closed: boolean;
  /** The skills each role carried when the job began (the role's own and the repo's). Their text is read again for each stage. */
  roleSkills?: Record<string, SkillRef[]>;
} & JobTrace;

/** Whether a parsed value has every field of a Job the pages read. A saved list is filtered by it, so one damaged entry cannot blank the Agents view. */
export const isJob = (v: unknown): v is Job => {
  const j = v as Partial<Job> | null;
  const str = (x: unknown) => typeof x === "string";
  return (
    !!j &&
    str(j.id) &&
    str(j.repo) &&
    str(j.task) &&
    str(j.ticket) &&
    Array.isArray(j.roles) &&
    Array.isArray(j.approved) &&
    Array.isArray(j.manualDone) &&
    !!j.workflow &&
    str(j.workflow.name) &&
    Array.isArray(j.workflow.stages) &&
    j.workflow.stages.every((s) => Array.isArray(s?.steps))
  );
};

export function newJob(p: {
  id: string;
  workflow: FrameworkWorkflow;
  roles: Role[];
  agents: Record<string, string | null>;
  repo: string;
  cwd: string | null;
  task: string;
  ticket: string;
  at: number;
  branch?: string;
  roleSkills?: Record<string, SkillRef[]>;
}): Job {
  const used = new Set(p.workflow.stages.flatMap((s) => [...s.steps.map((x) => x.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]));
  return {
    id: p.id,
    workflow: p.workflow,
    roles: p.roles.filter((r) => used.has(r.id)),
    agents: Object.fromEntries(Object.entries(p.agents).filter(([role]) => used.has(role))),
    repo: p.repo,
    cwd: p.cwd,
    task: p.task,
    ticket: p.ticket,
    createdAt: p.at,
    approved: [],
    manualDone: [],
    closed: false,
    ...(p.branch ? { branch: p.branch } : {}),
    ...(p.roleSkills ? { roleSkills: Object.fromEntries(Object.entries(p.roleSkills).filter(([role, refs]) => used.has(role) && refs.length > 0)) } : {}),
  };
}

/**
 * Whether a tab is the one a job runs in. The folder must match; when the job was started in an existing tab, only that
 * tab (by `seq`, which survives a restart) is the job's, so other tabs in the main checkout do not take it.
 */
export const jobInTab = (job: Pick<Job, "cwd" | "tabSeq">, tab: { cwd: string | null; seq?: number }): boolean =>
  job.cwd !== null && tab.cwd === job.cwd && (job.tabSeq === undefined || tab.seq === job.tabSeq);

/** A Workflow run as Claude Code recorded it: what a job reads. */
export type RunLike = { id: string; name: string; status: string; updated?: number | null; result?: unknown };

export type JobStageState = "pending" | "running" | "gate" | "defects" | "failed" | "done" | "manual" | "manual-done";
export type JobStage = { id: string; index: number; name: string; manual: boolean; gate: string; state: JobStageState; runId: string | null; result: unknown };

const resultStatus = (r: unknown): string | null =>
  r && typeof r === "object" && typeof (r as { status?: unknown }).status === "string" ? (r as { status: string }).status : null;

function stateOf(run: RunLike): JobStageState {
  if (run.status === "running") return "running";
  if (run.status !== "completed") return "failed";
  switch (resultStatus(run.result)) {
    case "GATE":
      return "gate";
    case "DEFECTS_LEFT":
      return "defects";
    case "DONE":
      return "done";
    default:
      // FAILED, or a result that is not what the generated script returns
      return "failed";
  }
}

/** Where each stage of the job stands. The newest run of a stage is the one that counts. */
export function jobStages(job: Job, runs: RunLike[]): JobStage[] {
  const stages = job.workflow.stages;
  const latest = stages.map((_s, i) =>
    runs.filter((r) => r.name === stageName(job.id, i)).reduce<RunLike | null>((best, r) => (!best || (r.updated ?? 0) > (best.updated ?? 0) ? r : best), null),
  );
  return stages.map((s: Stage, i) => {
    const run = latest[i];
    const manual = s.mode === "manual";
    let state: JobStageState = manual ? (job.manualDone.includes(s.id) ? "manual-done" : "manual") : run ? stateOf(run) : "pending";
    // A gate is passed once the user approved it, or the next stage has started (starting it is the approval).
    if (
      (state === "gate" || state === "defects") &&
      (job.approved.includes(s.id) || latest.slice(i + 1).some(Boolean) || job.manualDone.some((id) => stages.slice(i + 1).some((x) => x.id === id)))
    )
      state = "done";
    return { id: s.id, index: i, name: s.name, manual, gate: s.gate.trim(), state, runId: run?.id ?? null, result: run?.result };
  });
}

export type JobStatus = "ready" | "running" | "gate" | "failed" | "complete" | "closed";

/** The job as a whole: running, waiting for the user at a gate (or on blocking findings), failed, or ready for its next stage. */
export function jobProgress(job: Job, stages: JobStage[]): { status: JobStatus; current: number } {
  if (job.closed) return { status: "closed", current: stages.length };
  const current = stages.findIndex((s) => s.state !== "done" && s.state !== "manual-done");
  if (current < 0) return { status: "complete", current: stages.length };
  const s = stages[current];
  return {
    status: s.state === "running" ? "running" : s.state === "gate" || s.state === "defects" ? "gate" : s.state === "failed" ? "failed" : "ready",
    current,
  };
}

const PREV_MAX = 6000;

/** What the stage before carries into {{prev}}: its results, cut to a size a prompt can hold. */
export function prevResult(_job: Job, stages: JobStage[], index: number, say: Say = (k) => k): string {
  if (index <= 0) return "";
  const prev = stages[index - 1];
  if (prev.manual) return prev.state === "manual-done" ? `(${say("giai đoạn thủ công: người dùng đã làm")} ${prev.name})` : "";
  const r = prev.result as { results?: unknown } | undefined;
  if (!r) return "";
  const text = JSON.stringify(r.results ?? r);
  return text.length > PREV_MAX ? `${text.slice(0, PREV_MAX)}… (${say("đã cắt")})` : text;
}

/** The prompt that runs one stage: the script's path, one stage only, stop after it, and no approval for the user. */
export function stagePrompt(say: Say, job: Job, index: number, path: string): string {
  const s = job.workflow.stages[index];
  return [
    say('Chạy giai đoạn {n} "{stage}" của workflow "{workflow}" (job {job}).', { n: index + 1, stage: s.name, workflow: job.workflow.name, job: job.id }),
    say("Dùng công cụ Workflow với scriptPath:"),
    `  ${path}`,
    say("Không truyền args. Khi chạy xong, báo cáo kết quả của run rồi DỪNG. Không tự chạy giai đoạn khác, không duyệt gate thay tôi."),
    say("Nếu Workflow từ chối scriptPath (file ngoài thư mục làm việc), báo tôi rồi DỪNG: đừng đọc file bằng cách khác hay dán nội dung vào script."),
  ].join("\n");
}

/** A rejection is the user's own words; ikeTerm only starts the sentence. */
export function rejectPrompt(say: Say, job: Job, index: number): string {
  return say('Từ chối kết quả của giai đoạn {n} "{stage}" (job {job}). Lý do: ', { n: index + 1, stage: job.workflow.stages[index].name, job: job.id });
}

const roleOf = (roles: Role[], id: string) => roles.find((r) => r.id === id);

/** The skills of a role as an indented block under its line, or nothing. */
function skillBlock(say: Say, skills: SkillText[]): string {
  const { text } = embedSkills(skills);
  return text ? `  ${say("Skill của role (đọc và làm theo khi hợp)")}:\n${text.replace(/^/gm, "  ")}` : "";
}
const fillTask = (text: string, job: { task: string; ticket: string }) =>
  text.replaceAll("{{task}}", job.task).replaceAll("{{ticket}}", job.ticket).replaceAll("{{prev}}", "");

/** A manual stage handed to the Claude tab as plain text: each step's role, its instruction and task, and the MCP servers to use. */
export function manualPrompt(say: Say, job: Job, index: number, skillsFor?: (roleId: string) => SkillText[]): string {
  const s = job.workflow.stages[index];
  const steps = s.steps.map((p) => {
    const r = roleOf(job.roles, p.role);
    return [
      `- ${r?.name ?? p.role}: ${r?.instruction ?? ""}`,
      `  ${say("Việc")}: ${fillTask(p.task, job)}`,
      r?.inputs.trim() ? `  ${say("Đầu vào")}: ${r.inputs.trim()}` : "",
      r?.outputs.trim() ? `  ${say("Đầu ra")}: ${r.outputs.trim()}` : "",
      r?.done.trim() ? `  ${say("Xong khi")}: ${r.done.trim()}` : "",
      r?.mcp.length ? `  ${say("MCP nên dùng")}: ${r.mcp.join(", ")}` : "",
      r?.avoidMcp.length ? `  ${say("MCP không dùng")}: ${r.avoidMcp.join(", ")}` : "",
      skillBlock(say, skillsFor?.(p.role) ?? []),
    ]
      .filter(Boolean)
      .join("\n");
  });
  return [
    say('Làm giai đoạn {n} "{stage}" của workflow "{workflow}" (job {job}).', { n: index + 1, stage: s.name, workflow: job.workflow.name, job: job.id }),
    `${say("Việc")}: ${job.task}${job.ticket ? ` (${say("ticket")} ${job.ticket})` : ""}`,
    ...steps,
    say("Khi xong, báo cáo kết quả rồi DỪNG. Không duyệt gate thay tôi."),
  ].join("\n");
}

/**
 * The workflow as a text brief for the lead of a repo that runs its own agents: the stages in order, the roles (the repo's
 * own agent where one is bound), the instructions and the gates. No script, no mode command, no approval for the user.
 */
export function briefPrompt(
  say: Say,
  p: {
    workflow: FrameworkWorkflow;
    roles: Role[];
    agents: Record<string, string | null>;
    task: string;
    ticket: string;
    skillsFor?: (roleId: string) => SkillText[];
  },
): string {
  const name = (id: string) => {
    const r = roleOf(p.roles, id);
    const agent = p.agents[id];
    return `${r?.name ?? id}${agent ? ` (${agent})` : ""}`;
  };
  const stages = p.workflow.stages.map((s, i) => {
    const parts = [`${i + 1}. ${s.name}: ${s.steps.map((x) => name(x.role)).join(s.arrangement === "parallel" ? " ‖ " : " → ")}.`];
    if (s.fixLoop) parts.push(say("Vòng sửa tối đa {max}.", { max: s.fixLoop.max }));
    if (s.gate.trim()) parts.push(`${say("Gate")}: ${s.gate.trim()}.`);
    if (s.mode === "manual") parts.push(say("Chờ tôi bấm."));
    return parts.join(" ");
  });
  const used = [...new Set(p.workflow.stages.flatMap((s) => s.steps.map((x) => x.role)))];
  return [
    `${say("Việc")}: ${p.task}${p.ticket ? ` (${say("ticket")} ${p.ticket})` : ""}`,
    "",
    say('Quy trình đề xuất "{workflow}", theo thứ tự. Hãy chạy theo cách repo này vận hành agent, và hỏi tôi ở mỗi gate:', { workflow: p.workflow.name }),
    ...stages,
    "",
    `${say("Chỉ dẫn từng role")}:`,
    ...used.flatMap((id) => [`- ${name(id)}: ${roleOf(p.roles, id)?.instruction ?? ""}`, skillBlock(say, p.skillsFor?.(id) ?? [])].filter(Boolean)),
    "",
    say("Không duyệt gate thay tôi, không push hay merge."),
  ].join("\n");
}

/** What a button does. `stage` is a 0-based index. */
export type JobDo =
  | { type: "run"; stage: number }
  | { type: "ask"; stage: number; approve?: number }
  | { type: "approve"; stage: number }
  | { type: "reject"; stage: number }
  | { type: "manual-done"; stage: number }
  | { type: "close" }
  | { type: "refresh" }
  | { type: "live"; result: "pass" | "fail" }
  | { type: "close-ticket" }
  | { type: "reopened" }
  | { type: "link"; kind: "ticket" | "mr" | "branch"; value: string }
  | { type: "ask-ticket" }
  | { type: "ticket-state"; done: boolean }
  | { type: "new-monitor" }
  | { type: "skill" }
  | { type: "skill-link"; name: string; place: "iketerm" | "global" };
export type JobAction = { label: string; do: JobDo };

/**
 * The buttons a job offers, in order, the first being the main one. Every one of them starts something the user then reads
 * and sends: none of them sends a prompt or approves a gate by itself.
 */
export function jobActions(say: Say, _job: Job, stages: JobStage[], progress: { status: JobStatus; current: number }): JobAction[] {
  const { status, current } = progress;
  const n = (i: number) => i + 1;
  const at = stages[current];
  if (status === "closed" || status === "running") return [];
  if (status === "complete") return [{ label: say("Đóng job"), do: { type: "close" } }];
  const next = stages[current + 1];
  if (status === "gate") {
    const out: JobAction[] = [];
    if (!next) out.push({ label: say("Duyệt, đóng job"), do: { type: "close" } });
    else if (next.manual) {
      out.push({ label: say("Duyệt, nhờ tab Claude làm giai đoạn {n}…", { n: n(next.index) }), do: { type: "ask", stage: next.index, approve: current } });
      out.push({ label: say("Duyệt, tôi tự làm giai đoạn {n}", { n: n(next.index) }), do: { type: "approve", stage: current } });
    } else out.push({ label: say("Duyệt, chạy giai đoạn {n}…", { n: n(next.index) }), do: { type: "run", stage: next.index } });
    if (at.state === "defects") out.push({ label: say("Chạy lại giai đoạn {n}…", { n: n(current) }), do: { type: "run", stage: current } });
    out.push({ label: say("Từ chối…"), do: { type: "reject", stage: current } });
    return out;
  }
  if (status === "failed") return [{ label: say("Chạy lại giai đoạn {n}…", { n: n(current) }), do: { type: "run", stage: current } }];
  // ready: the stage at `current` has not run
  if (at.manual)
    return [
      { label: say("Nhờ tab Claude làm giai đoạn {n}…", { n: n(current) }), do: { type: "ask", stage: current } },
      { label: say("Đánh dấu giai đoạn {n} xong", { n: n(current) }), do: { type: "manual-done", stage: current } },
    ];
  return [{ label: say("Chạy giai đoạn {n}…", { n: n(current) }), do: { type: "run", stage: current } }];
}
