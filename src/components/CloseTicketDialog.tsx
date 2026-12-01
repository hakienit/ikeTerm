import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { CloseVia } from "@/lib/framework";
import { jobStages, type Job, type RunLike } from "@/lib/jobs";
import { tr } from "@/lib/i18n";
import type { JiraConfig } from "@/lib/monitor";
import { reported } from "@/lib/trace";
import { closeDescribe, closeTicket, refFor, type Env } from "@/lib/tracker";
import { envOf, execIn } from "@/lib/useJobTrace";
import { cn } from "@/lib/utils";

type Props = {
  job: Job;
  jobRuns: RunLike[];
  jira: JiraConfig | null;
  /** The tracker the job's ticket is in, when a key could be Jira or Linear. */
  source?: string;
  onClose: () => void;
  /** Types the prompt into the job's Claude tab, unsent. */
  onFill: (job: Job, text: string) => void;
  /** The ticket was closed through the integration: the job records it and closes. */
  onClosed: (job: Job, doneStatus: string) => void;
  /** How this repo's tickets are closed by default, and the user's change of it (kept with ikeTerm's framework). */
  via: CloseVia;
  onVia: (via: CloseVia) => void;
};

/**
 * Closing a job's ticket, two ways. A: a prompt typed into the Claude tab, which closes it with its own tools (MCP
 * included). B: ikeTerm does it with the tools of Settings › Integrations, after the user reads exactly what it will do
 * and confirms; B needs the live test to have passed.
 */
export function CloseTicketDialog({ job, jobRuns, jira, source, onClose, onFill, onClosed, via, onVia }: Props) {
  const v = useMemo(() => reported(job, jobStages(job, jobRuns)), [job, jobRuns]);
  const live = job.marks?.liveTest ?? v.liveTest;
  const mr = job.checks?.mr?.n ?? v.mr;
  const summary = [mr ? tr("MR !{n}", { n: mr }) : "", live === "pass" ? tr("test live đạt") : ""].filter(Boolean).join(", ");
  const [comment, setComment] = useState(tr("Đóng từ ikeTerm (job {id}){summary}", { id: job.id, summary: summary ? `: ${summary}` : "" }));
  const [status, setStatus] = useState(job.doneStatus ?? "Done");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [env, setEnv] = useState<Env | null>(null);
  useEffect(() => void envOf(job.repo, jira).then(setEnv, () => setEnv({ jira, host: null })), [job.repo, jira]);
  const ref = refFor(job.ticket, source);
  const lines = ref && env ? closeDescribe(ref, env, status, comment, tr) : null;
  const prompt = tr(
    "Đóng ticket {ticket} (job {id}). {summary}\nGhi vào ticket: link MR, commit và báo cáo test live. Dùng công cụ tracker (MCP) đã cấu hình cho repo này. Xong báo lại trạng thái ticket rồi DỪNG.",
    {
      ticket: job.ticket || "?",
      id: job.id,
      summary: summary ? `${summary}.` : "",
    },
  );
  const run = async () => {
    if (!ref || !env) return;
    setBusy(true);
    setError(null);
    const r = await closeTicket(execIn(job.repo), ref, env, comment, status, tr).catch((e) => ({ ok: false as const, error: String(e) }));
    setBusy(false);
    if (r.ok) {
      onClosed(job, status);
      onClose();
    } else setError(r.error);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tr("Đóng ticket {ticket}", { ticket: job.ticket || "" })}</DialogTitle>
          <DialogDescription>{tr("Cách A nhờ tab Claude làm. Cách B ikeTerm làm bằng Tích hợp, sau khi bạn đọc và xác nhận.")}</DialogDescription>
        </DialogHeader>
        <div role="group" aria-label={tr("Cách mặc định cho repo này")} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{tr("Cách mặc định cho repo này")}:</span>
          {(["claude", "integration"] as const).map((v) => (
            <Button key={v} size="xs" variant="outline" aria-pressed={via === v} onClick={() => onVia(v)}>
              {v === "claude" ? tr("A: hỏi tab Claude") : tr("B: ikeTerm qua Tích hợp")}
            </Button>
          ))}
        </div>
        <Card as="section" size="default" aria-label={tr("Cách A")} className={cn("grid gap-2 text-xs", via === "claude" ? "order-1" : "order-2")}>
          <b className="text-sm">{tr("Cách A: soạn prompt để tab Claude đóng")}</b>
          <CodeBlock className="max-h-40">{prompt}</CodeBlock>
          <div>
            <Button size="sm" onClick={() => (onFill(job, prompt), onClose())}>
              {tr("Điền vào tab…")}
            </Button>
          </div>
        </Card>
        <Card as="section" size="default" aria-label={tr("Cách B")} className={cn("grid gap-2 text-xs", via === "integration" ? "order-1" : "order-2")}>
          <b className="text-sm">{tr("Cách B: ikeTerm đóng qua Tích hợp")}</b>
          {!lines ? (
            <p className="text-muted-foreground">
              {tr(
                "ikeTerm chưa có công cụ cho ticket này: cần Jira ở Cài đặt › Tích hợp cho mã dạng ABC-12, hoặc repo GitHub/GitLab có gh/glab đăng nhập cho số issue. Dùng cách A.",
              )}
            </p>
          ) : (
            <>
              {ref?.kind === "jira" && (
                <label className="flex items-center gap-2">
                  {tr("Trạng thái đích")}
                  <Input className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} />
                </label>
              )}
              <label className="grid gap-1">
                {tr("Comment")}
                <Input value={comment} onChange={(e) => (setComment(e.target.value), setConfirm(false))} />
              </label>
              {confirm && (
                <Card tone="warning" role="group" aria-label={tr("Sẽ làm")} className="grid gap-1 rounded-lg p-2">
                  <b>{tr("Sẽ làm đúng những việc này:")}</b>
                  {lines.map((l) => (
                    <code key={l} className="break-words">
                      {l}
                    </code>
                  ))}
                </Card>
              )}
              {live !== "pass" && <p className="text-state-waiting">{tr('Cần test live đạt. Đánh dấu "Đạt" ở phần Truy vết khi bạn đã kiểm.')}</p>}
              {error && <p className="text-state-error">{tr("Không đóng được: {error}", { error })}</p>}
              <div className="flex gap-2">
                {!confirm ? (
                  <Button size="sm" disabled={live !== "pass"} onClick={() => setConfirm(true)}>
                    {tr("Đóng bằng Tích hợp…")}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => void run()}>
                      {tr("Xác nhận và chạy")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                      {tr("Hủy")}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </Card>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tr("Đóng hộp thoại")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
