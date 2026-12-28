import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TraceChain } from "@/components/TraceChain";
import { jobActions, jobInTab, jobProgress, jobStages, type Job, type JobAction, type JobDo, type JobStage, type JobStatus, type RunLike } from "@/lib/jobs";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { tabDir } from "@/lib/worktrees";
import { needsYou, type AgentInfo, type Tab } from "@/types";

/** A job with where each stage stands and the buttons it offers now. */
export type JobView = { job: Job; stages: JobStage[]; progress: { status: JobStatus; current: number }; actions: JobAction[] };

export function jobView(job: Job, runs: RunLike[]): JobView {
  const stages = jobStages(job, runs);
  const progress = jobProgress(job, stages);
  return { job, stages, progress, actions: jobActions(tr, job, stages, progress) };
}

/** A job that waits for the user: at a gate, on blocking findings, or after a failure. */
export const needsYouJob = (v: JobView | null) => !!v && (v.progress.status === "gate" || v.progress.status === "failed");

/** The job's next stage is a manual one: it waits for the user to do it (or hand it to the tab). */
export const manualWaiting = (v: JobView | null) => !!v && v.progress.status === "ready" && !!v.stages[v.progress.current]?.manual;

/** The job of ikeTerm's own workflow running in a tab: the newest one not closed, found by the tab's folder. */
export function jobOfTab(tab: Tab, jobs: Job[], runs: RunLike[]): JobView | null {
  const at = { cwd: tabDir(tab), seq: tab.seq };
  const job = jobs.filter((j) => !j.closed && jobInTab(j, at)).sort((a, b) => b.createdAt - a.createdAt)[0];
  return job ? jobView(job, runs) : null;
}

/**
 * Why a tab waits for the user, or null: its agent asks, a workflow gate holds, or its job stands at a gate, a failure or
 * a manual stage. An exited tab waits for nothing. The Board's "Cần bạn" column and Home share this rule.
 */
export const tabWait = (tab: Tab, agent: AgentInfo | undefined, gate: unknown, job: JobView | null): "agent" | "gate" | "job" | null =>
  tab.exited ? null : needsYou(agent) ? "agent" : gate ? "gate" : needsYouJob(job) || manualWaiting(job) ? "job" : null;

/** One short line on where the job stands. */
export function jobLabel(v: JobView): string {
  const { status, current } = v.progress;
  const s = v.stages[current];
  switch (status) {
    case "running":
      return tr("Giai đoạn {n} đang chạy: {stage}", { n: current + 1, stage: s.name });
    case "gate":
      return s.state === "defects" ? tr("Còn lỗi nặng sau vòng sửa ở giai đoạn {n}: {stage}", { n: current + 1, stage: s.name }) : `⛨ ${s.gate || s.name}`;
    case "failed":
      return tr("Giai đoạn {n} lỗi: {stage}", { n: current + 1, stage: s.name });
    case "ready":
      return s.manual
        ? tr("Giai đoạn {n} là việc của bạn: {stage}", { n: current + 1, stage: s.name })
        : tr("Sẵn sàng chạy giai đoạn {n}: {stage}", { n: current + 1, stage: s.name });
    case "complete":
      return tr("Job xong. Đóng khi bạn đã kiểm tra.");
    default:
      return tr("Job đã đóng");
  }
}

/** What the stage at a gate reported, a line per role, to read before approving. */
export function jobQuote(v: JobView): string {
  const s = v.stages[v.progress.current];
  const results = (s?.result as { results?: { role?: string; summary?: string | null }[] } | undefined)?.results ?? [];
  return results
    .filter((r) => r.summary)
    .map((r) => `${r.role}: ${String(r.summary).slice(0, 140)}`)
    .slice(0, 3)
    .join("\n");
}

const TONE: Record<JobStage["state"], string> = {
  pending: "bg-border",
  manual: "bg-border",
  running: "bg-state-busy/55",
  gate: "bg-state-waiting",
  defects: "bg-state-waiting",
  failed: "bg-state-error",
  done: "bg-state-busy",
  "manual-done": "bg-state-busy",
};

/** A segment per stage, coloured by where it stands. */
export function JobBar({ v }: { v: JobView }) {
  return (
    <div
      role="img"
      aria-label={tr("Giai đoạn {n} trên {total}", { n: Math.min(v.progress.current + 1, v.stages.length), total: v.stages.length })}
      className="flex gap-0.5"
    >
      {v.stages.map((s) => (
        <span key={s.id} title={`${s.index + 1}. ${s.name}`} className={cn("h-1.5 flex-1 rounded-sm", TONE[s.state])} />
      ))}
    </div>
  );
}

export function JobButtons({ v, onDo, size = "xs" }: { v: JobView; onDo: (job: Job, d: JobDo) => void; size?: "xs" | "sm" }) {
  return (
    <>
      {v.actions.map((a, i) => (
        <Button key={a.label} size={size} variant={i === 0 ? "default" : "outline"} onClick={() => onDo(v.job, a.do)}>
          {a.label}
        </Button>
      ))}
    </>
  );
}

const STATE_TEXT: Record<JobStage["state"], string> = {
  pending: "chưa chạy",
  manual: "chờ bạn",
  running: "đang chạy",
  gate: "xong · chờ bạn duyệt",
  defects: "còn lỗi nặng",
  failed: "lỗi",
  done: "xong",
  "manual-done": "bạn đã làm",
};

/** The job in a session's flow: its stages, where each stands, and the buttons. */
export function JobStrip({ v, onDo, hasMonitor }: { v: JobView; onDo: (job: Job, d: JobDo) => void; hasMonitor?: boolean }) {
  return (
    <Card as="section" aria-label={tr("Job {id}", { id: v.job.id })} className="mx-4 mt-2.5 grid gap-2 bg-card/40 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-(length:--text-compact)">{tr("Job {id}", { id: v.job.id })}</b>
        <span className="text-muted-foreground">{v.job.workflow.name}</span>
        {v.job.ticket && (
          <Badge variant="outline" className="border px-2 text-muted-foreground">
            {v.job.ticket}
          </Badge>
        )}
        <span className="ml-auto text-muted-foreground">{jobLabel(v)}</span>
      </div>
      <ol aria-label={tr("Giai đoạn")} className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-1.5">
        {v.stages.map((s) => (
          <Card
            as="li"
            tone="inset"
            key={s.id}
            className={cn(
              "rounded-lg px-2 py-1.5",
              (s.state === "gate" || s.state === "defects") && "border-state-waiting",
              s.state === "done" && "border-state-busy/45",
              s.state === "failed" && "border-state-error",
            )}
          >
            <b className="block truncate">
              {s.index + 1} {s.name}
            </b>
            <span className="text-(length:--text-caption) text-muted-foreground">{tr(STATE_TEXT[s.state])}</span>
          </Card>
        ))}
      </ol>
      {v.actions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <JobButtons v={v} onDo={onDo} />
        </div>
      )}
      <TraceChain job={v.job} stages={v.stages} onDo={onDo} hasMonitor={hasMonitor} />
    </Card>
  );
}
