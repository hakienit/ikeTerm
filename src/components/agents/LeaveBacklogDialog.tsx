// The one question on leaving Chờ xếp (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, Q39 a, AC282 to AC284). It writes nothing: it says what the move does and answers "cancel",
// "move" or "moveGive" to the card menu, which does the move (and, after a move that answered, opens the existing give dialog). "Hủy" comes first in the page, so it has the focus
// and Enter never confirms. Every text of the Việc and of its target is a JSX text child.
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import { leaveWords, type RuleState } from "@/lib/leaveBacklog";
import type { WorkItem } from "@/lib/viec";

export type LeaveAnswer = "cancel" | "move" | "moveGive";

export function LeaveBacklogDialog({
  item,
  rule,
  busy,
  onAnswer,
  returnTo,
}: {
  item: Pick<WorkItem, "key" | "assignee" | "assigneeTarget">;
  /** What the Desktop's own read of the column rules says for this Việc's repo (`ruleState`). */
  rule: RuleState;
  /** The move is going: no button answers a second time. */
  busy: boolean;
  onAnswer: (a: LeaveAnswer) => void;
  returnTo?: HTMLElement | null;
}) {
  const w = leaveWords(item, rule, tr);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onAnswer("cancel")}>
      <DialogContent
        showCloseButton={false}
        data-testid="leave-backlog-dialog"
        onCloseAutoFocus={(e) => {
          if (returnTo?.isConnected) {
            e.preventDefault();
            returnTo.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{w.title}</DialogTitle>
          <DialogDescription>{w.target}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 text-sm">
          <p>{w.notGiven}</p>
          {w.ruleLine && (
            <p data-testid="leave-backlog-rule" className="text-state-waiting">
              {w.ruleLine}
            </p>
          )}
          {w.giveOff && (
            <p data-testid="leave-backlog-give-off" className="text-xs text-muted-foreground">
              {w.giveOff}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onAnswer("cancel")}>
            {w.cancel}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onAnswer("move")}>
            {w.move}
          </Button>
          <Button type="button" disabled={busy || w.giveOff !== null} onClick={() => onAnswer("moveGive")}>
            {w.moveGive}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
