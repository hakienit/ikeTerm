// "Giao Việc…" from the Agent Board (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, AC276 to AC279): the owner picks one Việc of a list read on a click and gives it to an agent or
// an Đội. The one write is `host_item_edit` with `{ id, assigneeTarget: { kind, id } }` and nothing else; it starts nothing, and "Giao để chạy…" is a second, separate click that
// only hands the Việc to the existing give dialog. Before the write: a fresh `host_item_get`, then (in this order) the same target says so and sends nothing, then a replace asks. A
// refusal is shown once as the host says it, the lists are read again, and nothing is sent again by itself. Every text from the host is a JSX text child.
import { useId, useState, type KeyboardEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { boardWords, giveArgs, giveBlockWords, giveRows, holderOf, sameTarget, takesAssignee } from "@/lib/agentBoard";
import { confirmDialog } from "@/components/ConfirmHost";
import { STATUS_WORD, asHostError, type AssigneeRef, type ItemCard, type WorkItem } from "@/lib/viec";
import { tr } from "@/lib/i18n";
import { canGive } from "@/lib/viecGive";
import { useItemRead } from "@/lib/useOrg";
import { itemEdit, itemGet, readDetail, useTypedOff, useViecCaps } from "@/lib/useViec";

/** What the board gives to: the target as the host takes it, its name as the board shows it, and (for an Đội) the lead's line. */
export type GiveTarget = { ref: AssigneeRef; name: string; line: string | null };

export function BoardGive({
  target,
  onClose,
  onWrote,
  onRefused,
  onRun,
  returnTo,
}: {
  target: GiveTarget;
  onClose: () => void;
  /** The write answered: the board makes its pass again. */
  onWrote: () => void;
  /** A refusal (`invalid_args`, `not_found`): the board reads its lists again. Nothing is sent. */
  onRefused: () => void;
  /** The owner pressed "Giao để chạy…" and `canGive` said yes: the board opens the existing give dialog with this Việc. */
  onRun: (card: ItemCard) => void;
  returnTo?: HTMLElement | null;
}) {
  const w = boardWords(tr);
  const uid = useId();
  const caps = useViecCaps();
  const typedOff = useTypedOff();
  const { state, read } = useItemRead();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [gave, setGave] = useState<WorkItem | null>(null);
  const off = caps !== "ready";
  const rows = giveRows(state.items, query, target.ref);
  const pick = rows.find((r) => r.item.id === picked)?.item ?? null;

  async function give() {
    if (busy || !pick || off || typedOff) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    setGave(null);
    try {
      const { item } = await itemGet({ id: pick.id });
      if (sameTarget(item, target.ref)) {
        setInfo(w.already(target.name));
        return;
      }
      const holder = holderOf(item, tr);
      if (holder !== null && !(await confirmDialog(w.replaces(holder), { kind: "warning", okLabel: w.confirm, cancelLabel: w.cancel }))) return;
      const saved = await itemEdit(giveArgs(item, target.ref));
      setGave(saved.item);
      setInfo(w.done(target.name));
      onWrote();
    } catch (e) {
      const h = asHostError(e);
      setError(h.message);
      if (h.code === "invalid_args" || h.code === "not_found") onRefused();
    } finally {
      setBusy(false);
    }
  }

  /** The second click: read the Việc as the host holds it and let `canGive` decide. Nothing is started here. */
  async function toRun(item: WorkItem) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const d = await readDetail(item.id);
      if (d === null) {
        setError(w.runUnread);
        return;
      }
      const g = canGive(d.card, !off);
      if (g.ok) onRun(d.card);
      else setError(giveBlockWords(g.why, tr));
    } catch (e) {
      setError(asHostError(e).message);
    } finally {
      setBusy(false);
    }
  }

  // arrows move between the options; Enter or Space press the focused one
  function move(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
    if (next instanceof HTMLElement) next.focus();
  }

  const offer = gave !== null && gave.status !== "backlog" && takesAssignee(gave.status) && !!gave.repo;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
        data-testid="board-give-dialog"
        onCloseAutoFocus={(e) => {
          if (returnTo?.isConnected) {
            e.preventDefault();
            returnTo.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{w.giveFor(target.name)}</DialogTitle>
          <DialogDescription>{target.line ?? target.name}</DialogDescription>
        </DialogHeader>

        {off && (
          <Alert variant="warning">
            <AlertDescription>{w.notReady}</AlertDescription>
          </Alert>
        )}
        {typedOff && (
          <Alert variant="warning">
            <AlertDescription>{w.typedOff}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="error" role="alert" data-testid="board-give-error">
            <AlertDescription className="break-words text-state-error">{error}</AlertDescription>
          </Alert>
        )}
        {info && (
          <p role="status" data-testid="board-give-info" className="text-sm">
            {info}
          </p>
        )}
        {gave && gave.status === "backlog" && (
          <p data-testid="board-give-parked" className="text-xs text-muted-foreground">
            {w.parked}
          </p>
        )}

        <div className="grid gap-2">
          <div>
            <Button type="button" size="xs" variant="outline" disabled={state.phase === "loading"} onClick={() => read(false)}>
              {w.readList}
            </Button>
          </div>
          {state.phase !== "idle" && (
            <>
              <label className="grid gap-1.5 text-xs" htmlFor={`${uid}-q`}>
                {w.search}
              </label>
              <Input
                id={`${uid}-q`}
                value={query}
                autoComplete="off"
                aria-describedby={`${uid}-hint`}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              />
              <span id={`${uid}-hint`} className="text-(length:--text-caption) text-muted-foreground">
                {w.searchHint}
              </span>
              {state.phase === "loading" && (
                <p role="status" className="text-xs text-muted-foreground">
                  {w.reading}
                </p>
              )}
              {state.error && <p className="text-xs break-words text-state-error">{state.error}</p>}
              <div role="listbox" aria-label={w.listLabel} className="grid max-h-64 gap-1 overflow-y-auto">
                {rows.map(({ item, given }) => (
                  <button
                    type="button"
                    key={item.id}
                    role="option"
                    aria-selected={item.id === picked}
                    aria-disabled={busy}
                    onClick={() => {
                      if (busy) return;
                      // another row: what was said of the last give is no longer about it, and "Giao để chạy…" is not offered for the last Việc
                      setPicked(item.id);
                      setGave(null);
                      setInfo(null);
                    }}
                    onKeyDown={move}
                    className="grid w-full min-w-0 cursor-pointer gap-0.5 rounded-lg border px-2.5 py-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:border-ring aria-selected:bg-muted/50"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-mono text-muted-foreground">{item.key}</span>
                      <Badge variant="outline" className="text-(length:--text-2xs)">
                        {tr(STATUS_WORD[item.status])}
                      </Badge>
                      {given && <span className="text-state-waiting">{w.given}</span>}
                    </span>
                    <span className="font-semibold break-words">{item.title}</span>
                  </button>
                ))}
              </div>
              {state.phase === "done" && rows.length === 0 && <p className="text-xs text-muted-foreground">{w.noRows}</p>}
              {state.phase === "done" && (
                <span className="flex flex-wrap items-center gap-2 text-(length:--text-caption) text-muted-foreground">
                  {w.readAtClick}
                  {state.stopped && ` · ${w.partial(state.items.length)}`}
                  {state.stopped && (
                    <Button type="button" size="xs" variant="outline" onClick={() => read(true)}>
                      {w.readMore}
                    </Button>
                  )}
                </span>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {w.close}
          </Button>
          {offer && gave && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void toRun(gave)}>
              {w.giveToRun}
            </Button>
          )}
          <Button type="button" disabled={busy || off || typedOff || pick === null} onClick={() => void give()}>
            {w.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
