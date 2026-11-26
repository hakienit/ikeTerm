import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { PickSelect } from "@/components/PickSelect";
import { useState } from "react";
import { TraceChain } from "@/components/TraceChain";
import { jobStages, type Job, type JobDo, type RunLike } from "@/lib/jobs";
import { tr } from "@/lib/i18n";
import { CAUSES, MIN_SAMPLE, TARGET, causeOf, quality, type IncidentKind } from "@/lib/trace";
import { basename } from "@/lib/worktrees";
import { cn } from "@/lib/utils";

const WINDOWS = [7, 30, 90] as const;
const CAUSE_TEXT: Record<IncidentKind, string> = {
  "stage-failed": "Chặng kết thúc FAILED hoặc còn lỗi nặng",
  rejected: "Bạn từ chối ở gate",
  "live-failed": "Test live thất bại",
  reopened: "Ticket mở lại hoặc có bug sau đóng",
};
const pct = (r: number) => `${(r * 100).toFixed(1).replace(".", ",")}%`;

/**
 * The failure rate of ikeTerm's own workflow jobs: failed jobs over jobs closed in the window, against the 1% target. A
 * job counts once however many things went wrong. Failed jobs not closed yet are shown apart, outside the rate. With too
 * few closed jobs the panel says it cannot yet show a rate under the target.
 */
export function QualityPanel({
  jobs,
  jobRuns,
  onDo,
  monitoredRepos,
}: {
  jobs: Job[];
  jobRuns: RunLike[];
  onDo: (job: Job, d: JobDo) => void;
  monitoredRepos?: string[];
}) {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const [repo, setRepo] = useState("");
  const repos = [...new Set(jobs.map((j) => j.repo))];
  const q = quality(jobs, Date.now(), days, repo || undefined);
  const over = q.rate !== null && q.rate > TARGET;
  /** Jobs whose trace is shown: the open ones by default, and any the user opened. */
  const [shownJobs, setShownJobs] = useState<Record<string, boolean>>({});
  const isOpen = (j: Job) => shownJobs[j.id] ?? !j.closed;
  /** Opens a job's trace in the list below and scrolls to it. */
  const openJob = (id: string) => {
    setShownJobs((s) => ({ ...s, [id]: true }));
    requestAnimationFrame(() => document.querySelector(`[data-job="${id}"]`)?.scrollIntoView({ block: "center" }));
  };
  // Every job still open, and those closed in the window: the place to mark a live test, close a ticket or record a reopened one
  // for a job whose tab is gone.
  const from = Date.now() - days * 86_400_000;
  const listed = jobs
    .filter((j) => (!repo || j.repo === repo) && (!j.closed || (j.closedAt ?? j.createdAt) >= from))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 30);
  return (
    <div className="@container grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <b className="text-base">{tr("Chất lượng")}</b>
        <div role="group" aria-label={tr("Cửa sổ")} className="inline-flex rounded-lg border p-0.5">
          {WINDOWS.map((d) => (
            <Button
              variant="segment"
              size="xs"
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className="rounded-md px-3 py-1 text-xs text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              {tr("{n} ngày", { n: d })}
            </Button>
          ))}
        </div>
        <PickSelect
          label={tr("Repo")}
          className="w-48"
          value={repo}
          onChange={setRepo}
          options={[["", tr("Tất cả repo")], ...repos.map((r) => [r, basename(r)] as const)]}
        />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        <div className="rounded-xl border bg-card p-3" data-kpi="rate">
          <div className={cn("text-2xl font-bold", q.rate === null ? "" : over ? "text-state-error" : "text-state-busy")}>
            {q.rate === null ? "—" : pct(q.rate)}
          </div>
          <div className="text-xs text-muted-foreground">{tr("Tỷ lệ lỗi · mục tiêu dưới {target}", { target: pct(TARGET) })}</div>
        </div>
        <div className="rounded-xl border bg-card p-3" data-kpi="counts">
          <div className="text-2xl font-bold">
            {q.failed} / {q.closed}
          </div>
          <div className="text-xs text-muted-foreground">{tr("Job lỗi / job đã đóng")}</div>
        </div>
        <div className="rounded-xl border bg-card p-3" data-kpi="open-failed">
          <div className="text-2xl font-bold">{q.openFailed}</div>
          <div className="text-xs text-muted-foreground">{tr("Job lỗi chưa đóng (ngoài tỷ lệ)")}</div>
        </div>
        <div className="rounded-xl border bg-card p-3" data-kpi="sample">
          <div className={cn("text-lg font-bold", !q.enough && "text-state-waiting")}>{q.enough ? tr("Đủ mẫu") : tr("Chưa đủ mẫu")}</div>
          <div className="text-xs text-muted-foreground">{tr("Cần ít nhất {n} job đã đóng để thấy dưới 1%", { n: MIN_SAMPLE })}</div>
        </div>
      </div>
      <div className="grid gap-4 @4xl:grid-cols-2">
        <section className="rounded-xl border bg-card p-3">
          <Table aria-label={tr("Theo nguyên nhân")} className="text-xs">
            <TableCaption className="mt-0 mb-2 text-left text-sm font-semibold text-foreground caption-top">{tr("Theo nguyên nhân")}</TableCaption>
            <TableBody>
              {CAUSES.map((k) => (
                <TableRow key={k}>
                  <TableCell>{tr(CAUSE_TEXT[k])}</TableCell>
                  <TableCell className="text-right tabular-nums">{q.byCause[k]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
        <section className="rounded-xl border bg-card p-3">
          <Table aria-label={tr("Theo repo")} className="text-xs">
            <TableCaption className="mt-0 mb-2 text-left text-sm font-semibold text-foreground caption-top">{tr("Theo repo")}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("Repo")}</TableHead>
                <TableHead className="text-right">{tr("Đóng")}</TableHead>
                <TableHead className="text-right">{tr("Lỗi")}</TableHead>
                <TableHead className="text-right">{tr("Tỷ lệ")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.byRepo.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-muted-foreground">
                    {tr("Chưa có job nào đóng trong cửa sổ này.")}
                  </TableCell>
                </TableRow>
              )}
              {q.byRepo.map((r) => (
                <TableRow key={r.repo}>
                  <TableCell>{basename(r.repo)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.closed}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.failed}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(r.failed / r.closed)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">
        {tr("Một job chỉ tính một lần, dù dính nhiều nguyên nhân; nguyên nhân hiện là cái nặng nhất. Job lỗi nào chưa đóng nằm ngoài tỷ lệ cho tới khi đóng.")}
      </p>
      <div>
        <b className="text-sm">{tr("Job lỗi gần đây")}</b>
        {q.recent.length === 0 ? (
          <p className="pt-1 text-xs text-muted-foreground">{tr("Không có job lỗi trong cửa sổ này.")}</p>
        ) : (
          <Table aria-label={tr("Job lỗi gần đây")} className="mt-1 text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>{tr("Job")}</TableHead>
                <TableHead>{tr("Repo")}</TableHead>
                <TableHead>{tr("Nguyên nhân")}</TableHead>
                <TableHead>{tr("Ticket")}</TableHead>
                <TableHead>{tr("Trạng thái")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.recent.map(({ job, cause }) => (
                <TableRow key={job.id}>
                  <TableCell className="max-w-72 truncate">{job.task.slice(0, 80) || job.id}</TableCell>
                  <TableCell>{basename(job.repo)}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="border-state-error/40 text-state-error">
                      {tr(CAUSE_TEXT[causeOf(job) ?? cause])}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-muted-foreground">{job.ticket}</TableCell>
                  <TableCell className="text-muted-foreground">{job.closed ? tr("đã đóng") : tr("chưa đóng")}</TableCell>
                  <TableCell className="text-right">
                    <Button size="xs" variant="ghost" onClick={() => openJob(job.id)}>
                      {tr("Mở")}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <div>
        <b className="text-sm">{tr("Job")}</b>
        {listed.length === 0 ? (
          <p className="pt-1 text-xs text-muted-foreground">{tr("Chưa có job nào trong cửa sổ này.")}</p>
        ) : (
          listed.map((j) => (
            <Collapsible
              key={j.id}
              open={isOpen(j)}
              onOpenChange={(o) => setShownJobs((s) => ({ ...s, [j.id]: o }))}
              className="mt-1 rounded-xl border bg-card/40 px-3 py-2 text-xs"
              data-job={j.id}
            >
              <CollapsibleTrigger className="flex w-full cursor-pointer flex-wrap items-center gap-1.5 text-left">
                <b>{j.task.slice(0, 70) || j.id}</b> <span className="text-muted-foreground">{basename(j.repo)}</span>{" "}
                {j.ticket && <span className="rounded-full border px-2 text-muted-foreground">{j.ticket}</span>}{" "}
                <span className="text-muted-foreground">{j.closed ? tr("đã đóng") : tr("chưa đóng")}</span>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <TraceChain job={j} stages={jobStages(j, jobRuns)} onDo={onDo} hasMonitor={monitoredRepos ? monitoredRepos.includes(j.repo) : true} />
              </CollapsibleContent>
            </Collapsible>
          ))
        )}
      </div>
    </div>
  );
}
