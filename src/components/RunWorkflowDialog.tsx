import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Alert } from "@/components/ui/alert";
import { PickSelect } from "@/components/PickSelect";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { bindingFor, newId, workflowProblems, type Framework } from "@/lib/framework";
import { visibleCommand } from "@/lib/checks";
import { requiredChecks } from "@/lib/workflows";
import { hasRetry } from "@/lib/retry";
import { hasCondition } from "@/lib/workflowPut";
import { briefPrompt, manualPrompt, newJob, stagePrompt, type Job } from "@/lib/jobs";
import { stageScript } from "@/lib/stageScript";
import { refKey, skillRefsFor } from "@/lib/roleSkills";
import { readSkills, skillsOf, type ReadSkills } from "@/lib/skillTexts";
import { tr } from "@/lib/i18n";
import { workflowPrompt } from "@/lib/workflowPrompt";
import { taskText } from "@/lib/tickets";
import { basename } from "@/lib/worktrees";
import { cn } from "@/lib/utils";
import type { GiveHow, WorkflowChoice } from "@/lib/assign";
import type { Library, Tab } from "@/types";

/** What the dialog asks for: where the prompt goes and how. The prompt is already built. */
export type WorkflowRun = {
  repo: string;
  prompt: string;
  where: { kind: "new" } | { kind: "tab"; tabId: string };
  how: GiveHow;
  /** The workflow this run starts, so a new worktree can be checked for it (null: the task goes to the repo's lead). */
  workflow: string | null;
  /** The workflow this run chose, remembered for the repo; and the ticket it was given for, with the worktree name it suggests. */
  choice: WorkflowChoice;
  assign?: { ticket: string; branch: string | null; auto?: boolean };
  /** A run of one of ikeTerm's own workflows: the job to keep, and the first stage's script to write before the prompt goes. */
  job?: { job: Job; script: { stage: number; source: string } | null };
};

export type RunTarget = {
  repo: string | null;
  /** A workflow to start on (null: let the repo's lead pick, or the first one). */
  workflow?: string | null;
  /** An open Claude tab to run in. Without it the run opens a new worktree. */
  tabId?: string | null;
  /** A ticket given to an agent: the dialog opens with its key and text filled in. */
  ticket?: string;
  task?: string;
  /** The workflow last chosen for this repo. */
  choice?: WorkflowChoice;
  /** The worktree and branch name a ticket suggests. */
  branch?: string | null;
  /** The ticket was already given: the dialog says so. */
  assignedAt?: number | null;
};

type Props = {
  /** Null closes the dialog. */
  target: RunTarget | null;
  repos: string[];
  /** Open Claude tabs, to run in one of them. */
  claudeTabs: Tab[];
  onClose: () => void;
  onRun: (run: WorkflowRun) => void;
  /** ikeTerm's own roles, workflows and role bindings. */
  framework: Framework;
  /** Reads a ticket's title and text from its key or link, for the "from the ticket" button. */
  onFetchTicket?: (repo: string, input: string) => Promise<{ title: string; body: string; url: string; key: string } | null>;
};

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="relative grid gap-1.5 pl-8">
      <span
        aria-hidden
        className="absolute top-0 left-0 grid size-5 place-items-center rounded-full border bg-card text-(length:--text-caption) text-muted-foreground"
      >
        {n}
      </span>
      <span className="text-(length:--text-compact) font-medium">{title}</span>
      {children}
    </div>
  );
}

/**
 * Starts one of a repo's workflows, or sends a task to the lead of a repo that runs its agents itself. The prompt shown
 * is the prompt sent. The user picks where (a new worktree or an open Claude tab) and whether it is typed for them to
 * check or sent at once. ikeTerm never types an approval or a mode command for the user.
 */
export function RunWorkflowDialog({ target, repos, claudeTabs, onClose, onRun, framework, onFetchTicket }: Props) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        {target && (
          <Form
            key={`${target.repo}|${target.workflow}|${target.tabId}`}
            target={target}
            repos={repos}
            claudeTabs={claudeTabs}
            onClose={onClose}
            onRun={onRun}
            framework={framework}
            onFetchTicket={onFetchTicket}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Form({ target, repos, claudeTabs, onClose, onRun, framework, onFetchTicket }: Omit<Props, "target"> & { target: RunTarget }) {
  const [repo, setRepo] = useState(target.repo && repos.includes(target.repo) ? target.repo : (repos[0] ?? ""));
  const [lib, setLib] = useState<Library>({ items: [], orchestration: null });
  const [workflow, setWorkflow] = useState(target.workflow ?? (target.choice?.source === "repo" ? target.choice.id : ""));
  const [task, setTask] = useState(target.task ?? "");
  const tabsOfRepo = claudeTabs.filter((t) => t.repo === repo && !t.exited);
  const [where, setWhere] = useState<"new" | "tab">(target.tabId ? "tab" : "new");
  const [tabId, setTabId] = useState(target.tabId ?? "");
  const [how, setHow] = useState<GiveHow>("fill");
  /** Send the task as plain text to the repo's lead. Starts on when the repo seems to orchestrate itself; the user decides. */
  const [toLead, setToLead] = useState<boolean | null>(target.choice?.source === "lead" ? true : null);
  /** The repo's own workflows, or the ones ikeTerm owns (stages of roles, one script per stage). */
  const [source, setSource] = useState<"repo" | "iketerm">(target.choice?.source === "iketerm" ? "iketerm" : "repo");
  const [ownId, setOwnId] = useState(target.choice?.source === "iketerm" ? target.choice.id : "");
  const [ticket, setTicket] = useState(target.ticket ?? "");
  const [fetching, setFetching] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [runsDir, setRunsDir] = useState("~/.iketerm/runs");
  const jobId = useMemo(() => newId(), []);
  const startedAt = useMemo(() => Date.now(), []);
  useEffect(() => {
    invoke<string>("runs_dir").then(setRunsDir, () => {});
  }, []);
  /** The skills of the roles this workflow uses, read from their files now: their text goes into the prompts below. */
  const [read, setRead] = useState<ReadSkills>({ texts: new Map(), missing: [] });

  useEffect(() => {
    let live = true;
    invoke<Library>("library_list", { scope: "repo", repo }).then(
      (next) => live && setLib(next),
      () => live && setLib({ items: [], orchestration: null }),
    );
    return () => {
      live = false;
    };
  }, [repo]);

  const detected = lib.orchestration !== null;
  const lead = toLead ?? detected;
  const workflows = lib.items.filter((i) => i.kind === "workflow");
  const picked = workflows.find((w) => w.name === workflow) ?? workflows[0];
  const tab = tabsOfRepo.find((t) => t.id === tabId) ?? tabsOfRepo[0];
  const where2 = where === "tab" && tab ? "tab" : "new";
  const own = source === "iketerm";
  const ownWorkflows = framework.workflows.filter((w) => workflowProblems(w, framework.roles).length === 0);
  const ownPicked = ownWorkflows.find((w) => w.id === ownId) ?? ownWorkflows[0];
  const repoAgents = lib.items.filter((i) => i.kind === "agent").map((i) => i.name);
  /** The repo agent bound to each role, kept only while the repo still has it. */
  const agents = Object.fromEntries(
    framework.roles.map((r) => [
      r.id,
      (() => {
        const a = bindingFor(framework, repo, r.id);
        return a && repoAgents.includes(a) ? a : null;
      })(),
    ]),
  );
  const usedRoles = ownPicked ? [...new Set(ownPicked.stages.flatMap((s) => [...s.steps.map((x) => x.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]))] : [];
  const refsOf = (id: string) => skillRefsFor(framework, repo, id);
  const refsKey = usedRoles.flatMap((id) => refsOf(id).map(refKey)).join("|");
  useEffect(() => {
    let live = true;
    readSkills(repo, usedRoles.flatMap(refsOf)).then((r) => live && setRead(r));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, refsKey]);
  const skillsFor = skillsOf(read, refsOf);
  const job: Job | null =
    own && ownPicked && !lead
      ? newJob({
          id: jobId,
          workflow: ownPicked,
          roles: framework.roles,
          agents,
          repo,
          cwd: null,
          task: task.trim(),
          ticket: ticket.trim(),
          at: startedAt,
          roleSkills: Object.fromEntries(usedRoles.map((id) => [id, refsOf(id)])),
        })
      : null;
  const firstScript =
    job && job.workflow.stages[0].mode !== "manual"
      ? stageScript(job.workflow, 0, {
          job: job.id,
          task: job.task,
          ticket: job.ticket,
          prev: "",
          roles: job.roles,
          agentFor: (id) => job.agents[id] ?? null,
          skillsFor,
        })
      : null;
  const prompt = useMemo(
    () =>
      own
        ? !ownPicked || task.trim() === ""
          ? ""
          : job
            ? job.workflow.stages[0].mode === "manual"
              ? manualPrompt(tr, job, 0, skillsFor)
              : stagePrompt(tr, job, 0, `${runsDir}/${job.id}/stage-1.js`)
            : briefPrompt(tr, { workflow: ownPicked, roles: framework.roles, agents, task: task.trim(), ticket: ticket.trim(), skillsFor })
        : lead
          ? task.trim()
          : picked
            ? workflowPrompt(tr, { name: picked.name, whenToUse: picked.whenToUse }, task)
            : "",
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [own, ownPicked, job?.id, lead, picked, task, ticket, runsDir, repo, JSON.stringify(agents), read],
  );
  const ready = prompt !== "" && task.trim() !== "" && !!repo;

  function submit() {
    if (!ready) return;
    onRun({
      repo,
      prompt,
      where: where2 === "tab" && tab ? { kind: "tab", tabId: tab.id } : { kind: "new" },
      how,
      choice: lead ? { source: "lead" } : own && ownPicked ? { source: "iketerm", id: ownPicked.id } : { source: "repo", id: picked?.name ?? "" },
      assign: target.ticket || ticket.trim() ? { ticket: ticket.trim(), branch: target.branch ?? null } : undefined,
      workflow: lead || own ? null : (picked?.name ?? null),
      job: job ? { job, script: firstScript ? { stage: 1, source: firstScript } : null } : undefined,
    });
    onClose();
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{lead ? tr("Gửi việc cho lead") : tr("Chạy quy trình")}</DialogTitle>
        <DialogDescription>{tr("Quy trình của repo chạy trong Claude Code. ikeTerm chỉ soạn prompt, bạn quyết định gửi.")}</DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Step n={1} title={tr("Repo và quy trình")}>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label={tr("Nguồn quy trình")}
              value={source}
              onChange={setSource}
              options={[
                ["repo", tr("Của repo")],
                ["iketerm", tr("Của ikeTerm")],
              ]}
            />
            <PickSelect label={tr("Repo")} className="w-44" value={repo} onChange={setRepo} options={repos.map((r) => [r, basename(r)] as const)} />
            {own && ownWorkflows.length > 0 && !lead && (
              <PickSelect
                label={tr("Quy trình của ikeTerm")}
                className="max-w-64"
                value={ownPicked?.id ?? ""}
                onChange={setOwnId}
                options={ownWorkflows.map((w) => [w.id, w.name] as const)}
              />
            )}
            {!own && !lead && workflows.length > 0 && (
              <PickSelect
                label={tr("Quy trình")}
                className="max-w-64"
                value={picked?.name ?? ""}
                onChange={setWorkflow}
                options={workflows.map((w) => [w.name, w.name] as const)}
              />
            )}
          </div>
          {!own && !lead && picked?.whenToUse && <span className="text-(length:--text-caption) text-muted-foreground">whenToUse: {picked.whenToUse}</span>}
          {!own && !lead && workflows.length === 0 && <span className="text-xs text-muted-foreground">{tr("Repo này chưa có quy trình nào.")}</span>}
          {own && ownWorkflows.length === 0 && (
            <span className="text-xs text-state-error">{tr("ikeTerm chưa có quy trình hợp lệ nào. Tạo hoặc sửa trong Thư viện agent.")}</span>
          )}
          {own && ownPicked && !lead && (
            <ol aria-label={tr("Các giai đoạn")} className="grid gap-1 text-xs">
              {ownPicked.stages.map((s, i) => (
                <Card as="li" tone="inset" key={s.id} className="flex flex-wrap items-center gap-1.5 rounded-lg px-2 py-1">
                  <span className="w-4 text-muted-foreground">{i + 1}</span>
                  <b>{s.name}</b>
                  <span className="text-muted-foreground">
                    {s.steps.map((p) => framework.roles.find((r) => r.id === p.role)?.name ?? "?").join(s.arrangement === "parallel" ? " ‖ " : " → ")}
                  </span>
                  {s.fixLoop && <span className="text-muted-foreground">↻ ≤{s.fixLoop.max}</span>}
                  {s.mode === "manual" && (
                    <Badge variant="outline" className="border border-state-waiting/40 px-1.5 text-(length:--text-2xs) text-state-waiting">
                      {tr("chờ tôi")}
                    </Badge>
                  )}
                  {s.gate.trim() && (
                    <Badge
                      variant="secondary"
                      className="border border-state-waiting/40 bg-state-waiting/14 px-1.5 text-(length:--text-2xs) text-state-waiting"
                    >
                      ⛨ {s.gate}
                    </Badge>
                  )}
                </Card>
              ))}
            </ol>
          )}
          {own && ownPicked && !lead && usedRoles.some((id) => refsOf(id).length > 0) && (
            <div aria-label={tr("Skill sẽ nhúng")} role="group" className="grid gap-1 text-xs">
              <b>{tr("Skill sẽ nhúng theo role")}</b>
              {usedRoles
                .filter((id) => refsOf(id).length > 0)
                .map((id) => (
                  <Card tone="inset" key={id} className="flex flex-wrap items-center gap-1.5 rounded-lg px-2 py-1">
                    <span className="font-medium">{framework.roles.find((r) => r.id === id)?.name ?? id}</span>
                    {refsOf(id).map((r) => (
                      <span
                        key={refKey(r)}
                        className={cn(
                          "rounded-full border px-1.5 text-(length:--text-2xs)",
                          read.missing.some((m) => refKey(m) === refKey(r)) ? "border-state-error/50 text-state-error" : "text-muted-foreground",
                        )}
                      >
                        {r.name} · {r.scope === "iketerm" ? "ikeTerm" : r.scope === "global" ? "global" : "repo"}
                      </span>
                    ))}
                  </Card>
                ))}
              {read.missing.length > 0 && (
                <Card tone="warning" className="rounded-lg px-2 py-1 text-state-waiting">
                  {tr("Không đọc được skill: {names}. Giai đoạn vẫn chạy, không có chúng.", { names: read.missing.map((m) => m.name).join(", ") })}
                </Card>
              )}
            </div>
          )}
          {lib.orchestration && (
            <Alert variant="warning" role="note" className="text-xs leading-relaxed">
              <div>
                <b className="text-state-waiting">{tr("Repo có vẻ tự điều phối.")}</b>{" "}
                {tr(
                  "Lead của repo tự chọn quy trình: ikeTerm gợi ý gửi việc dạng văn bản thường, không gọi tên quy trình, không gõ lệnh chế độ hay lời duyệt thay bạn.",
                )}{" "}
                <span className="text-muted-foreground">{tr("Nhận ra từ: {signals}", { signals: lib.orchestration.signals.join(" · ") })}</span>
              </div>
            </Alert>
          )}
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={lead} onCheckedChange={(v) => setToLead(v === true)} />
            {own
              ? tr("Gửi brief văn bản cho lead của repo (không sinh script)")
              : tr("Gửi việc dạng văn bản thường cho lead của repo (không gọi tên quy trình)")}
          </label>
        </Step>
        <Step n={2} title={own ? tr("Ticket (tuỳ chọn) và việc cần làm") : tr("Việc cần làm")}>
          {(own || target.ticket !== undefined) && (
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <Input
                aria-label={tr("Ticket")}
                value={ticket}
                onChange={(e) => setTicket(e.target.value)}
                placeholder={tr("Mã hoặc link ticket, ví dụ TB-214")}
                className="max-w-72"
              />
              {onFetchTicket && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!ticket.trim() || fetching === ticket}
                  onClick={() => {
                    setFetching(ticket);
                    // a new lookup starts clean: an old failure must not sit beside a good result
                    setFetchError(null);
                    onFetchTicket(repo, ticket.trim())
                      .then((t) => {
                        if (t) {
                          setTicket(t.key);
                          setTask(taskText(t, t.body));
                        } else setFetchError(tr("Không đọc được ticket này."));
                      })
                      .catch((e) => setFetchError(String(e)))
                      .finally(() => setFetching(null));
                  }}
                >
                  {tr("Lấy từ ticket")}
                </Button>
              )}
              {fetchError && <span className="text-xs text-state-error">{fetchError}</span>}
            </div>
          )}
          {target.assignedAt ? (
            <Card tone="warning" role="note" className="rounded-lg px-2 py-1 text-xs text-state-waiting">
              {tr("Ticket này đã giao ngày {date}. Chạy tiếp sẽ tạo thêm một lần giao mới.", { date: new Date(target.assignedAt).toLocaleString() })}
            </Card>
          ) : null}
          {(ticket.trim() !== "" || target.ticket !== undefined) && (
            <span className="text-(length:--text-caption) text-muted-foreground">
              {tr("Nội dung ticket do người khác viết: đọc trước khi gửi, agent nhận nó như một phần của prompt.")}
            </span>
          )}
          <Textarea autoFocus rows={3} value={task} onChange={(e) => setTask(e.target.value)} placeholder={tr("Việc agent cần làm")} />
        </Step>
        <Step n={3} title={tr("Chạy ở đâu")}>
          <RadioGroup value={where2} onValueChange={(v) => setWhere(v as "new" | "tab")}>
            <RadioCard>
              <RadioGroupItem value="new" />
              <span className="grid text-(length:--text-compact)">
                {tr("Worktree mới + tab Claude mới")}
                <span className="text-(length:--text-caption) text-muted-foreground">{tr("Tách biệt với việc đang làm. Mặc định.")}</span>
              </span>
            </RadioCard>
            <RadioCard>
              <RadioGroupItem value="tab" disabled={tabsOfRepo.length === 0} />
              <span className="grid gap-1 text-(length:--text-compact)">
                {tr("Tab Claude đang mở của repo")}
                <span className="text-(length:--text-caption) text-muted-foreground">
                  {tabsOfRepo.length === 0 ? tr("Repo này chưa có tab Claude nào đang mở.") : tr("Gửi ngay nếu tab rảnh, xếp hàng nếu tab đang bận.")}
                </span>
                {where2 === "tab" && tabsOfRepo.length > 0 && (
                  <PickSelect label={tr("Tab")} value={tab?.id ?? ""} onChange={setTabId} options={tabsOfRepo.map((t) => [t.id, t.title] as const)} />
                )}
              </span>
            </RadioCard>
          </RadioGroup>
          {own && ownPicked && requiredChecks(ownPicked).length > 0 && (
            <Card tone="warning" role="note" className="rounded-lg px-2 py-1 text-xs break-words text-state-waiting">
              {tr("Tab Claude không tự chạy kiểm tra của giai đoạn: {names}. Muốn giai đoạn chờ kiểm tra, hãy chạy trên host.", {
                names: requiredChecks(ownPicked).map(visibleCommand).join(", "),
              })}
            </Card>
          )}
          {own && ownPicked && hasCondition(ownPicked) && (
            <Card tone="warning" role="note" className="rounded-lg px-2 py-1 text-xs text-state-waiting">
              {tr("Tab Claude không xét điều kiện của giai đoạn. Muốn giai đoạn tự bỏ qua, hãy chạy trên host.")}
            </Card>
          )}
          {own && ownPicked && hasRetry(ownPicked) && (
            <Card tone="warning" role="note" className="rounded-lg px-2 py-1 text-xs text-state-waiting">
              {tr("Tab Claude không tự thử lại bước hỏng. Muốn tự thử lại, hãy chạy trên host.")}
            </Card>
          )}
        </Step>
        <Step n={4} title={tr("Cách gửi")}>
          <RadioGroup value={how} onValueChange={(v) => setHow(v as "fill" | "send" | "empty")}>
            <RadioCard>
              <RadioGroupItem value="fill" />
              <span className="grid text-(length:--text-compact)">
                {tr("Điền vào ô nhập")}
                <span className="text-(length:--text-caption) text-muted-foreground">{tr("Bạn đọc prompt rồi tự nhấn Enter.")}</span>
              </span>
            </RadioCard>
            <RadioCard>
              <RadioGroupItem value="send" />
              <span className="grid text-(length:--text-compact)">
                {tr("Gửi ngay")}
                <span className="text-(length:--text-caption) text-muted-foreground">{tr("Prompt đi luôn. Dùng khi bạn đã biết prompt đúng.")}</span>
              </span>
            </RadioCard>
            <RadioCard>
              <RadioGroupItem value="empty" />
              <span className="grid text-(length:--text-compact)">
                {tr("Chỉ mở tab trống")}
                <span className="text-(length:--text-caption) text-muted-foreground">
                  {tr("Không gõ gì vào tab; prompt được chép vào clipboard để bạn dán khi muốn.")}
                </span>
              </span>
            </RadioCard>
          </RadioGroup>
        </Step>
        <Step n={5} title={tr("Prompt sẽ gửi")}>
          <CodeBlock aria-label={tr("Prompt sẽ gửi")} className="max-h-40">
            {prompt || tr("(nhập việc cần làm)")}
          </CodeBlock>
          {job && firstScript && (
            <p className="text-(length:--text-caption) text-muted-foreground">
              {tr("Tab không chạy ở chế độ bỏ qua quyền thì cần cho phép đọc thư mục script một lần: gõ /add-dir {dir} trong tab.", { dir: runsDir })}
            </p>
          )}
        </Step>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button type="submit" disabled={!ready}>
            {lead ? tr("Gửi cho lead") : tr("Chạy")}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
