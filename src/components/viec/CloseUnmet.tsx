// "Đóng dù chưa đạt" (V4-6, AC46): the question after a "Xong" the host refused for a required check. The names and states are the host's
// (`check.unmet`), each a JSX text child. "Hủy" comes first in the page, so it has the focus and Enter never confirms. Closing starts no check;
// "Chạy kiểm tra" does, only when the owner presses it. It is offered only while the folder of the newest Lượt giao has a required check, and it
// runs the required checks of the approved list, no other (the button on the Việc runs the whole list). A host with no fence is said so above it,
// so it is offered only once the host has said which it is.
import { useEffect, useId, useRef } from "react";
import { Play, ShieldOff } from "lucide-react";
import { LOOK } from "@/components/ChecksPart";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { anyOpen, canRunRequired, requiredNames, STATE_WORD, visibleCommand, type RowState } from "@/lib/checks";
import { tr } from "@/lib/i18n";
import { heldFocus } from "@/lib/useAskWhenClear";
import { visible } from "@/lib/transcript";
import { useCanFence, useChecks } from "@/lib/useChecks";
import type { ItemCard } from "@/lib/viec";
import { LOCAL_HOST } from "@/lib/workflows";
import type { CheckUnmet } from "@/types";

export function CloseUnmet({
  card,
  checks,
  again,
  off,
  busy,
  onCancel,
  onConfirm,
  onRan,
  returnTo,
}: {
  card: ItemCard;
  checks: CheckUnmet[];
  /** Asked again: the host refused the answer to the question before. */
  again: boolean;
  off: boolean;
  /** The close is going: no button answers a second time. */
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  /** The checks were asked. */
  onRan: () => void;
  returnTo?: HTMLElement | null;
}) {
  // not always the card: Tab out of a field opens this from a button beside the field, and a next key must not land on the card's menu
  const had = useRef<Element | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent
        showCloseButton={false}
        data-testid="close-unmet-dialog"
        onOpenAutoFocus={() => (had.current = document.activeElement)}
        onCloseAutoFocus={(e) => {
          // nothing had the focus: the card takes it, no key acts on it, while the next Space on its button would open the menu
          const back = heldFocus(had.current) ?? returnTo?.closest<HTMLElement>("article");
          if (back?.isConnected) {
            e.preventDefault();
            back.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{tr("Đóng {key} dù chưa đạt?", { key: card.item.key })}</DialogTitle>
          <DialogDescription>
            {again && <span className="block text-state-waiting">{tr("Kiểm tra chưa đạt đã đổi từ lúc hỏi. Xem lại trước khi đóng.")}</span>}
            {tr("Những kiểm tra bắt buộc này chưa đạt. Đóng vẫn được, và tên của chúng được ghi lại.")}
          </DialogDescription>
        </DialogHeader>
        <ul className="grid max-h-64 min-w-0 gap-1.5 overflow-auto">
          {checks.map((c) => {
            const state = Object.hasOwn(STATE_WORD, c.state) ? (c.state as RowState) : "refused";
            const look = LOOK[state];
            return (
              <li key={c.name} className="flex min-w-0 items-center gap-2">
                <Badge variant={look.tone}>
                  <look.icon aria-hidden="true" className={state === "running" ? "animate-spin" : undefined} />
                  {tr(STATE_WORD[state])}
                </Badge>
                <b className="min-w-0 text-xs break-all">{c.name ? visibleCommand(c.name) : tr("danh sách kiểm tra")}</b>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {tr("Hủy")}
          </Button>
          {card.newest && <RunRequired key={card.newest.task} task={card.newest.task} item={card.item.id} off={off} busy={busy} onRan={onRan} />}
          <Button type="button" variant="destructive" disabled={off || busy} onClick={onConfirm}>
            {busy ? tr("Đang đóng…") : tr("Đóng dù chưa đạt")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RunRequired({ task, item, off, busy, onRan }: { task: string; item: string; off: boolean; busy: boolean; onRan: () => void }) {
  const c = useChecks(LOCAL_HOST, { task }, off, item);
  // "Hủy" while the host has not answered: the answer then opens nothing
  const asking = useRef(true);
  useEffect(() => {
    asking.current = true;
    return () => void (asking.current = false);
  }, []);
  const canFence = useCanFence(LOCAL_HOST, c.results?.list?.repo ?? null, c.readAt);
  const warning = useId();
  if (!c.results || !canRunRequired(c.results) || canFence === null) return null;
  const required = requiredNames(c.results);
  return (
    <>
      {c.problem && (
        <p role="alert" className="order-first w-full text-xs break-words text-state-error">
          {tr("Không xếp được kiểm tra: {why}", { why: visible(c.problem.why) })}
        </p>
      )}
      {!canFence && (
        // above the buttons in both layouts: the narrow footer is stacked in reverse
        <Alert variant="warning" className="order-last sm:order-first">
          <ShieldOff aria-hidden="true" />
          <AlertDescription id={warning} className="text-xs">
            {tr("Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn.")}
          </AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        variant="outline"
        aria-describedby={canFence ? undefined : warning}
        disabled={off || busy || c.sending || anyOpen(c.results)}
        onClick={() => void c.run(required).then((took) => took && asking.current && onRan())}
      >
        <Play data-icon="inline-start" />
        {tr("Chạy kiểm tra")}
      </Button>
    </>
  );
}
