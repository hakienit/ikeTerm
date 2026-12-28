import { invoke } from "@tauri-apps/api/core";
import type { WorkflowRun } from "@/components/RunWorkflowDialog";
import type { GiveHow, WorkflowChoice } from "@/lib/assign";
import { bindingFor, newId, workflowProblems, type Framework } from "@/lib/framework";
import { manualPrompt, newJob, stagePrompt } from "@/lib/jobs";
import { skillRefsFor } from "@/lib/roleSkills";
import { readSkills, skillsOf } from "@/lib/skillTexts";
import { stageScript } from "@/lib/stageScript";
import { workflowPrompt } from "@/lib/workflowPrompt";
import type { Library } from "@/types";

type Say = (key: string, params?: Record<string, string | number>) => string;

/**
 * The run for a ticket given to an agent without the run dialog (a Monitor set to give new issues by itself): the same prompt
 * and the same job the dialog would build for this workflow. Null with the reason when the workflow cannot run.
 */
export async function composeRun(p: {
  framework: Framework;
  repo: string;
  choice: WorkflowChoice;
  task: string;
  ticket: string;
  how: GiveHow;
  branch: string | null;
  auto?: boolean;
  say: Say;
}): Promise<{ run: WorkflowRun } | { error: string }> {
  const { framework, repo, choice, task, ticket, how, say } = p;
  const base = { repo, how, choice, where: { kind: "new" as const }, assign: { ticket, branch: p.branch, ...(p.auto ? { auto: true } : {}) } };
  if (choice.source === "lead") return { run: { ...base, prompt: task, workflow: null } };
  const lib = await invoke<Library>("library_list", { scope: "repo", repo }).catch(() => ({ items: [], orchestration: null }) as Library);
  if (choice.source === "repo") {
    const wf = lib.items.find((i) => i.kind === "workflow" && i.name === choice.id);
    return wf
      ? { run: { ...base, prompt: workflowPrompt(say, { name: wf.name, whenToUse: wf.whenToUse }, task), workflow: wf.name } }
      : { error: say("Repo không có quy trình {name}.", { name: choice.id }) };
  }
  const wf = framework.workflows.find((w) => w.id === choice.id);
  if (!wf || workflowProblems(wf, framework.roles).length > 0) return { error: say("Quy trình của ikeTerm không dùng được.") };
  const repoAgents = lib.items.filter((i) => i.kind === "agent").map((i) => i.name);
  const agents = Object.fromEntries(
    framework.roles.map((r) => {
      const a = bindingFor(framework, repo, r.id);
      return [r.id, a && repoAgents.includes(a) ? a : null];
    }),
  );
  const usedRoles = [...new Set(wf.stages.flatMap((s) => [...s.steps.map((x) => x.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]))];
  const refsOf = (id: string) => skillRefsFor(framework, repo, id);
  const read = await readSkills(repo, usedRoles.flatMap(refsOf));
  const skillsFor = skillsOf(read, refsOf);
  const job = newJob({
    id: newId(),
    workflow: wf,
    roles: framework.roles,
    agents,
    repo,
    cwd: null,
    task,
    ticket,
    at: Date.now(),
    roleSkills: Object.fromEntries(usedRoles.map((id) => [id, refsOf(id)])),
  });
  const first = job.workflow.stages[0];
  if (first.mode === "manual") return { run: { ...base, prompt: manualPrompt(say, job, 0, skillsFor), workflow: null, job: { job, script: null } } };
  const source = stageScript(job.workflow, 0, {
    job: job.id,
    task: job.task,
    ticket: job.ticket,
    prev: "",
    roles: job.roles,
    agentFor: (id) => job.agents[id] ?? null,
    skillsFor,
  });
  const runsDir = await invoke<string>("runs_dir").catch(() => "~/.iketerm/runs");
  return { run: { ...base, prompt: stagePrompt(say, job, 0, `${runsDir}/${job.id}/stage-1.js`), workflow: null, job: { job, script: { stage: 1, source } } } };
}
