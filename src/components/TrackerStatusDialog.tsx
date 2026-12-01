import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import type { JiraConfig } from "@/lib/monitor";
import { refFor, setTicketStatus, statusDescribe, type Env } from "@/lib/tracker";
import { envOf, execIn } from "@/lib/useJobTrace";

type Props = {
  repo: string;
  /** The ticket key (`TB-214`, `#12`) and the status the column sets. */
  ticket: string;
  status: string;
  /** The tracker the ticket is in, when a key could be Jira or Linear. */
  source?: string;
  jira: JiraConfig | null;
  onClose: () => void;
  /** The status was set on the tracker. */
  onDone: () => void;
};

/**
 * Setting a ticket's status on the tracker when a card is dropped in a column that asks for it. It shows exactly what will be
 * done and does it once, when the user confirms; nothing else is written. When it fails the card stays where it was and the
 * reason is shown, with the statuses Jira can move to.
 */
export function TrackerStatusDialog({ repo, ticket, status, source, jira, onClose, onDone }: Props) {
  const [env, setEnv] = useState<Env | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void envOf(repo, jira).then(setEnv, () => setEnv({ jira, host: null })), [repo, jira]);
  const ref = refFor(ticket, source);
  const lines = ref && env ? statusDescribe(ref, env, status, tr) : null;
  const run = async () => {
    if (!ref || !env) return;
    setBusy(true);
    setError(null);
    const r = await setTicketStatus(execIn(repo), ref, env, status, tr).catch((e) => ({ ok: false as const, error: String(e) }));
    setBusy(false);
    if (r.ok) {
      onDone();
      onClose();
    } else setError(r.error);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr("Đặt trạng thái {ticket} trên tracker?", { ticket })}</DialogTitle>
          <DialogDescription>{tr("ikeTerm chỉ làm đúng việc dưới đây, một lần, khi bạn xác nhận. Không comment, không ghi gì khác.")}</DialogDescription>
        </DialogHeader>
        {env === null ? (
          <p className="text-xs text-muted-foreground">{tr("Đang kiểm tra…")}</p>
        ) : lines ? (
          <Card tone="warning" role="group" aria-label={tr("Sẽ làm")} className="grid gap-1 rounded-lg p-2.5 text-xs">
            {lines.map((l) => (
              <code key={l} className="break-words">
                {l}
              </code>
            ))}
          </Card>
        ) : (
          <p className="text-xs text-state-waiting">
            {tr("ikeTerm chưa đặt được trạng thái “{status}” cho ticket này: Jira cần cài ở Cài đặt › Tích hợp; GitHub và GitLab chỉ có open hoặc closed.", {
              status,
            })}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-state-error">
            {tr("Không đặt được: {error}", { error })} {tr("Thẻ ở lại cột cũ.")}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={!lines || busy} onClick={() => void run()}>
            {tr("Xác nhận và chạy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
