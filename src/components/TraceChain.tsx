import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Job, JobDo, JobStage } from "@/lib/jobs";
import { tr } from "@/lib/i18n";
import { hasReopened, looksReopened, safeUrl, traceOf, troubles, type LinkSource, type LinkState } from "@/lib/trace";
import { cn } from "@/lib/utils";

const TONE: Record<LinkState, string> = {
  ok: "border-state-busy/45",
  bad: "border-state-error bg-state-error/8",
  wait: "border-state-waiting bg-state-waiting/8",
  none: "border-dashed",
};
const SOURCE: Record<Exclude<LinkSource, null>, string> = { result: "result", monitor: "monitor", tay: "tay" };

const ago = (at: number) => {
  const min = Math.max(0, Math.round((Date.now() - at) / 60_000));
  return min < 1 ? tr("vừa xong") : min < 60 ? tr("{n} phút trước", { n: min }) : tr("{n} giờ trước", { n: Math.round(min / 60) });
};

/**
 * A job's trace: ticket, branch and commit, merge request, merge, live test, close. Each link says where it was learned:
 * `result` (a stage reported it), `monitor` (ikeTerm looked it up with the tools of Settings › Integrations) or `tay`
 * (the user said so). The buttons only look again or record the user's own word; closing the ticket opens a dialog.
 */
export function TraceChain({
  job,
  stages,
  onDo,
  hasMonitor = true,
}: {
  job: Job;
  stages: JobStage[];
  onDo: (job: Job, d: JobDo) => void;
  /** Some Monitor of the job's repo runs: it is what makes the lookups follow the repo. */ hasMonitor?: boolean;
}) {
  const [paste, setPaste] = useState<{ key: "ticket" | "mr" | "branch"; value: string } | null>(null);
  const links = traceOf(job, stages, tr);
  const bad = troubles(links);
  return (
    <section aria-label={tr("Truy vết")} className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <b>{tr("Truy vết")}</b>
        <span className="text-muted-foreground">{job.checks ? tr("kiểm lần cuối {when}", { when: ago(job.checks.at) }) : tr("chưa kiểm")}</span>
        {bad > 0 && <span className="rounded-full border border-state-error/40 px-2 text-state-error">{tr("{count} vấn đề", { count: bad })}</span>}
        {job.checks?.error && (
          <span className="truncate text-state-error" title={job.checks.error}>
            {tr("Lỗi khi kiểm: {error}", { error: job.checks.error })}
          </span>
        )}
        <Button size="xs" variant="outline" className="ml-auto" onClick={() => onDo(job, { type: "refresh" })}>
          <RefreshCw data-icon="inline-start" />
          {tr("Kiểm tra lại")}
        </Button>
      </div>
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-1.5">
        {links.map((l) => {
          const href = l.url ? safeUrl(l.url) : null;
          return (
            <li key={l.key} className={cn("min-w-0 rounded-lg border bg-background px-2 py-1.5", TONE[l.state])} data-link={l.key} data-state={l.state}>
              <b className="flex items-center gap-1">
                <span className="truncate">{l.label}</span>
                {l.source && <span className="rounded border px-1 text-[10px] font-normal text-muted-foreground">{SOURCE[l.source]}</span>}
              </b>
              <span className="block break-words text-[11px] text-muted-foreground">{l.text}</span>
              {href && (
                <a className="text-[11px] text-ring underline" href={href} target="_blank" rel="noreferrer">
                  {tr("Mở")}
                </a>
              )}
              {l.state === "none" && (l.key === "ticket" || l.key === "mr" || l.key === "branch") && (
                <div>
                  {paste?.key === l.key ? (
                    <form
                      className="mt-1 flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (paste.value.trim()) onDo(job, { type: "link", kind: l.key as "ticket" | "mr" | "branch", value: paste.value.trim() });
                        setPaste(null);
                      }}
                    >
                      <Input
                        autoFocus
                        className="h-6 min-w-0 text-xs"
                        aria-label={l.label}
                        value={paste.value}
                        onChange={(e) => setPaste({ ...paste, value: e.target.value })}
                      />
                      <Button size="xs" type="submit">
                        {tr("Lưu")}
                      </Button>
                    </form>
                  ) : (
                    <Button size="xs" variant="ghost" onClick={() => setPaste({ key: l.key as "ticket" | "mr" | "branch", value: "" })}>
                      {tr("Dán…")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {job.closed && !hasReopened(job) && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5",
            looksReopened(job) ? "border-state-error/40 bg-state-error/8" : "border-dashed",
          )}
        >
          <span>
            {looksReopened(job)
              ? tr("Ticket {ticket} đang mở lại sau khi job đóng.", { ticket: job.ticket })
              : tr("Job đã đóng. Nếu ticket bị mở lại hoặc có bug sau khi đóng, ghi nhận ở đây.")}
          </span>
          <Button size="xs" variant="outline" onClick={() => onDo(job, { type: "reopened" })}>
            {tr("Ghi nhận: ticket bị mở lại")}
          </Button>
        </div>
      )}
      {job.ticket && (!job.checks?.ticket || job.checks.ticket.by === "tay") && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">{tr("Trạng thái ticket")}:</span>
          <Button size="xs" variant="outline" onClick={() => onDo(job, { type: "ask-ticket" })}>
            {tr("Hỏi tab Claude")}
          </Button>
          <Button size="xs" variant="outline" aria-pressed={job.checks?.ticket?.done === true} onClick={() => onDo(job, { type: "ticket-state", done: true })}>
            {tr("Ticket đã đóng")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            aria-pressed={job.checks?.ticket?.done === false}
            onClick={() => onDo(job, { type: "ticket-state", done: false })}
          >
            {tr("Ticket đang mở")}
          </Button>
        </div>
      )}
      {!hasMonitor && (
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span>{tr("Repo này chưa có Monitor issue hoặc CI: trace chỉ cập nhật khi bạn bấm kiểm tra lại.")}</span>
          <Button size="xs" variant="outline" onClick={() => onDo(job, { type: "new-monitor" })}>
            {tr("Tạo monitor cho repo này")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">{tr("Test live")}:</span>
        <Button size="xs" variant="outline" aria-pressed={job.marks?.liveTest === "pass"} onClick={() => onDo(job, { type: "live", result: "pass" })}>
          {tr("Đạt")}
        </Button>
        <Button size="xs" variant="outline" aria-pressed={job.marks?.liveTest === "fail"} onClick={() => onDo(job, { type: "live", result: "fail" })}>
          {tr("Không đạt")}
        </Button>
        <span className="mx-1 text-muted-foreground">·</span>
        <Button size="xs" variant="outline" onClick={() => onDo(job, { type: "close-ticket" })}>
          {tr("Đóng ticket…")}
        </Button>
        {job.checks?.ticket?.done && !job.closed && (
          <Button size="xs" variant="outline" onClick={() => onDo(job, { type: "close" })}>
            {tr("Ticket đã đóng: đóng job")}
          </Button>
        )}
      </div>
    </section>
  );
}
