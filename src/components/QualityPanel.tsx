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
  /** Opens a job's trace in the list below and scrolls to it. */
  const openJob = (id: string) => {
    const el = document.querySelector<HTMLDetailsElement>(`[data-job="${id}"]`);
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ block: "center" });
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
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className="rounded-md px-3 py-1 text-xs text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              {tr("{n} ngày", { n: d })}
            </button>
          ))}
        </div>
        <select aria-label={tr("Repo")} className="rounded-md border bg-background px-2 py-1 text-xs" value={repo} onChange={(e) => setRepo(e.target.value)}>
          <option value="">{tr("Tất cả repo")}</option>
          {repos.map((r) => (
            <option key={r} value={r}>
              {basename(r)}
            </option>
          ))}
        </select>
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
        <table className="w-full text-xs">
          <caption className="pb-1 text-left text-sm font-semibold">{tr("Theo nguyên nhân")}</caption>
          <tbody>
            {CAUSES.map((k) => (
              <tr key={k} className="border-b">
                <td className="py-1.5">{tr(CAUSE_TEXT[k])}</td>
                <td className="py-1.5 text-right">{q.byCause[k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="w-full text-xs">
          <caption className="pb-1 text-left text-sm font-semibold">{tr("Theo repo")}</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-normal">{tr("Repo")}</th>
              <th className="py-1 text-right font-normal">{tr("Đóng")}</th>
              <th className="py-1 text-right font-normal">{tr("Lỗi")}</th>
              <th className="py-1 text-right font-normal">{tr("Tỷ lệ")}</th>
            </tr>
          </thead>
          <tbody>
            {q.byRepo.map((r) => (
              <tr key={r.repo} className="border-b">
                <td className="py-1.5">{basename(r.repo)}</td>
                <td className="py-1.5 text-right">{r.closed}</td>
                <td className="py-1.5 text-right">{r.failed}</td>
                <td className="py-1.5 text-right">{pct(r.failed / r.closed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {tr("Một job chỉ tính một lần, dù dính nhiều nguyên nhân; nguyên nhân hiện là cái nặng nhất. Job lỗi nào chưa đóng nằm ngoài tỷ lệ cho tới khi đóng.")}
      </p>
      <div>
        <b className="text-sm">{tr("Job lỗi gần đây")}</b>
        {q.recent.length === 0 ? (
          <p className="pt-1 text-xs text-muted-foreground">{tr("Không có job lỗi trong cửa sổ này.")}</p>
        ) : (
          <table className="mt-1 w-full text-xs">
            <tbody>
              {q.recent.map(({ job, cause }) => (
                <tr key={job.id} className="border-b">
                  <td className="py-1.5">{job.task.slice(0, 60) || job.id}</td>
                  <td className="py-1.5">{basename(job.repo)}</td>
                  <td className="py-1.5">
                    <span className="rounded-full border border-state-error/40 px-2 text-state-error">{tr(CAUSE_TEXT[causeOf(job) ?? cause])}</span>
                  </td>
                  <td className="py-1.5 text-muted-foreground">{job.ticket}</td>
                  <td className="py-1.5 text-muted-foreground">{job.closed ? tr("đã đóng") : tr("chưa đóng")}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" className="text-ring underline" onClick={() => openJob(job.id)}>
                      {tr("Mở")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <b className="text-sm">{tr("Job")}</b>
        {listed.length === 0 ? (
          <p className="pt-1 text-xs text-muted-foreground">{tr("Chưa có job nào trong cửa sổ này.")}</p>
        ) : (
          listed.map((j) => (
            <details key={j.id} open={!j.closed} className="mt-1 rounded-xl border bg-card/40 px-3 py-2 text-xs" data-job={j.id}>
              <summary className="cursor-pointer">
                <b>{j.task.slice(0, 70) || j.id}</b> <span className="text-muted-foreground">{basename(j.repo)}</span>{" "}
                {j.ticket && <span className="rounded-full border px-2 text-muted-foreground">{j.ticket}</span>}{" "}
                <span className="text-muted-foreground">{j.closed ? tr("đã đóng") : tr("chưa đóng")}</span>
              </summary>
              <div className="pt-2">
                <TraceChain job={j} stages={jobStages(j, jobRuns)} onDo={onDo} hasMonitor={monitoredRepos ? monitoredRepos.includes(j.repo) : true} />
              </div>
            </details>
          ))
        )}
      </div>
    </div>
  );
}
