// The detail page of one Việc: its fields, its chain (Lượt giao, lần chạy, Plans, gates, lần chạy quy trình, pull requests), the audit trail, and the
// timeline (docs/v1-4-desktop-board-spec.md 3.4, 13.3). Every text from the host is a JSX text child, never markup or a link; an address opens only
// through `openLink`. Nothing here moves a status: it reads, links, unlinks and opens the review.
import { failureWords } from "@/lib/transcript";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChecksPart } from "@/components/ChecksPart";
import { LinkDialog, focusBack } from "@/components/viec/ViecDialogs";
import { ViecGive } from "@/components/viec/ViecGive";
import { GATE_WORD, STATE_WORD, TYPE_WORD, word } from "@/components/viec/words";
import { TaskReviewDialog } from "@/components/TaskReviewDialog";
import { RecordButton, RunRecord, type RecordAt } from "@/components/RunRecord";
import { useHasRecords } from "@/lib/useTranscript";
import { merge, summary, usd, type LogEvent } from "@/components/HostTimelineView";
import { targetWords } from "@/lib/assignee";
import { tr } from "@/lib/i18n";
import { safeUrl } from "@/lib/trace";
import { requestOf } from "@/lib/places";
import { auditList, itemEvents, itemUnlink, openLink, readDetail, taskWaits, useGen, useViecCaps, writeEpoch } from "@/lib/useViec";
import {
  STATUS_WORD,
  asHostError,
  eventLines,
  runCost,
  type AuditEntry,
  type AuditFlag,
  type HostError,
  type ItemCard,
  type ItemDetailOk,
  type AuditListOk,
  type ItemEventsOk,
} from "@/lib/viec";
import { canGive, runLeftOpen } from "@/lib/viecGive";
import { createPoller, createRereads, pollEvents } from "@/lib/viecPoll";
import { LOCAL_HOST } from "@/lib/workflows";
import { decidedText } from "@/components/HostTasksView";
import { auditDevice, deviceOf, eventDevices, phoneWords, type Phones } from "@/lib/phoneDecider";
import { usePhones } from "@/lib/usePhones";

const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : "—");

/** The names `cut` may hold, each shown in the region of the list it names. A name not listed here is shown at the end of the page. */
const CUT_LISTS = ["tasks", "runs", "plans", "gates", "wfruns", "prs"];

function Region({ name, cut, children }: { name: string; cut?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={name} className="grid gap-1.5 rounded-lg border p-2.5">
      <h4 className="text-xs font-semibold">{name}</h4>
      {children}
      {cut}
    </section>
  );
}

// ---- audit rows ----

function AuditRows({ rows, phones }: { rows: AuditEntry[]; phones: Phones }) {
  return (
    <ul className="grid gap-1">
      {rows.map((r) => (
        <li key={r.num} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-mono text-muted-foreground">#{r.num}</span>
          <span className="break-all font-medium">{r.kind}</span>
          <span className="break-all">{r.actor === "phone" ? phoneWords(tr, auditDevice(r) ?? "", phones) : r.actor}</span>
          <span className="text-muted-foreground">{when(r.at)}</span>
          {(r.from || r.to) && (
            <span className="break-all text-muted-foreground">
              {r.from ?? "—"} → {r.to ?? "—"}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The decisions made before a link, by the id of the gate, Plan or lần chạy quy trình decided. Read when pressed, not before. */
function BeforeLink({ id }: { id: string }) {
  const [state, setState] = useState<{ rows: AuditEntry[]; next: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const phones = usePhones(LOCAL_HOST, (state?.rows ?? []).map(auditDevice));
  async function read(before?: number) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const page = await auditList(before === undefined ? { target: id } : { target: id, before });
      // the filter is on the target alone: the rows made after the link come back too, and belong to "Quyết định"
      const rows = page.rows.filter((r) => r.item === null);
      setState((s) => ({ rows: [...(before === undefined ? [] : (s?.rows ?? [])), ...rows], next: page.next ?? null }));
    } catch (e) {
      const h = asHostError(e);
      setMessage(h.code === "host_too_old" ? tr("Host này chưa có bản ghi quyết định.") : h.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-1">
      <Button size="xs" variant="outline" className="w-fit" disabled={busy} onClick={() => void read()}>
        {tr("Quyết định trước khi nối")}
      </Button>
      {message && <span className="text-xs break-words text-state-error">{message}</span>}
      {state &&
        (state.rows.length === 0 ? (
          <span className="text-xs text-muted-foreground">{tr("Chưa có quyết định nào.")}</span>
        ) : (
          <AuditRows rows={state.rows} phones={phones} />
        ))}
      {state?.next != null && (
        <Button size="xs" variant="ghost" className="w-fit" disabled={busy} onClick={() => void read(state.next!)}>
          {tr("Thêm")}
        </Button>
      )}
    </div>
  );
}

// ---- the detail ----

export function ViecDetail({
  seed,
  off,
  onClose,
  onChanged,
  returnTo,
}: {
  seed: ItemCard;
  /** The host is not ready: nothing is written. */
  off: boolean;
  onClose: () => void;
  /** A write made here: the board reads again. */
  onChanged: (id?: string) => void;
  returnTo?: HTMLElement | null;
}) {
  const id = seed.item.id;
  const [detail, setDetail] = useState<ItemDetailOk | null>(null);
  const [error, setError] = useState<HostError | null>(null);
  const [n, setN] = useState(0);
  const caps = useViecCaps();
  const g = useGen();
  const [reviewing, setReviewing] = useState(false);
  const [linking, setLinking] = useState(false);
  const records = useHasRecords(LOCAL_HOST, caps === "ready", g);
  const [record, setRecord] = useState<RecordAt | null>(null);
  const openRecord = (task: string, back: HTMLElement, execution?: string) => setRecord({ hostId: LOCAL_HOST, hostName: tr("Máy này"), task, execution, back });
  const [giving, setGiving] = useState<{ from: HTMLElement | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The Lượt giao whose unlink was not sent: it waits for a place. Said at its row, the top of the page may be scrolled away. */
  const [held, setHeld] = useState<string | null>(null);
  /** An unlink is out: the buttons are off, so a second press sends no second one. */
  const [unlinking, setUnlinking] = useState(false);

  // once when opened, again on demand, after a write made here, and when the host is ready again after a restart (a new generation). StrictMode's
  // second effect, and a reload press, share the call in flight; a read after any write is its own call (`readDetail`). Nothing is read while the host is
  // not ready: the last read stays.
  useEffect(() => {
    if (caps !== "ready") return;
    let live = true;
    readDetail(id).then(
      (d) => {
        if (!live) return;
        if (d) (setDetail(d), setError(null));
        else setError({ code: "none", message: tr("Host này không có trang chi tiết Việc.") });
      },
      (e) => live && setError(asHostError(e)),
    );
    return () => {
      live = false;
    };
  }, [id, n, g, caps === "ready"]); // eslint-disable-line react-hooks/exhaustive-deps

  const card = detail?.card ?? seed;
  const it = card.item;
  // a typed assignee shows the stored text as the name, its kind and what the host says it is now; no typed value shows the text as it always did
  const assigneeWords = targetWords(it.assigneeTarget, tr);
  const assigneeWarn =
    !!it.assigneeTarget &&
    (it.assigneeTarget.unreadable === true ||
      it.assigneeTarget.missing === true ||
      it.assigneeTarget.workflowMissing === true ||
      (it.assigneeTarget.kind === "agent" && it.assigneeTarget.state !== "available"));
  const reload = () => setN((x) => x + 1);
  const give = canGive(card, !off);

  // ---- the audit trail of the Việc ----
  const [audit, setAudit] = useState<{ rows: AuditEntry[]; next: number | null; flag: AuditFlag } | null>(null);
  const [auditMsg, setAuditMsg] = useState<string | null>(null);
  const [auditOff, setAuditOff] = useState(false);
  // at most one audit read in flight: the first page (shared by StrictMode's second effect) or one "Thêm"
  const auditFlight = useRef<{ kind: "first" | "more"; p: Promise<AuditListOk>; epoch: number } | null>(null);
  // one re-read queued behind the read in flight, whoever asks; it reads only if the detail is still open and the host ready when its turn comes
  const [rereads] = useState(() => createRereads<AuditListOk>());
  const alive = useRef(true);
  const ready = useRef(false);
  ready.current = caps === "ready";
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // the "Thêm" button is off while a read is going (the ref is the guard, the state only draws the button)
  const [auditBusy, setAuditBusy] = useState(false);
  const startAudit = (kind: "first" | "more", args: Parameters<typeof auditList>[0]) => {
    const p: Promise<AuditListOk> = auditList(args).finally(() => {
      if (auditFlight.current?.p === p) {
        auditFlight.current = null;
        setAuditBusy(false);
      }
    });
    auditFlight.current = { kind, p, epoch: writeEpoch() };
    setAuditBusy(true);
    return p;
  };
  useEffect(() => {
    if (caps !== "ready") return;
    let live = true;
    setAuditMsg(null);
    // Share the first page in flight while nothing was written since it began (StrictMode's second effect, a reload press). Else wait for the read in
    // flight and read again, once, however many runs ask (a read that began before a write would show the page as it was).
    const cur = auditFlight.current;
    const first: Promise<AuditListOk | null> = !cur
      ? startAudit("first", { item: id })
      : cur.kind === "first" && cur.epoch === writeEpoch()
        ? cur.p
        : rereads.after(cur.p, () => (alive.current && ready.current ? startAudit("first", { item: id }) : null));
    first.then(
      (p) => live && p && (setAudit({ rows: p.rows, next: p.next ?? null, flag: p.flag }), setAuditOff(false), setAuditMsg(null)),
      (e) => {
        if (!live) return;
        const h = asHostError(e);
        if (h.code === "host_too_old") setAuditOff(true);
        else setAuditMsg(h.message);
      },
    );
    return () => {
      live = false;
    };
  }, [id, n, g, caps === "ready"]); // eslint-disable-line react-hooks/exhaustive-deps
  async function moreAudit() {
    if (auditFlight.current || !audit || audit.next === null) return;
    try {
      const p = await startAudit("more", { item: id, before: audit.next });
      setAudit((a) => (a ? { rows: [...a.rows, ...p.rows.filter((r) => !a.rows.some((x) => x.num === r.num))], next: p.next ?? null, flag: p.flag } : a));
    } catch (e) {
      setAuditMsg(asHostError(e).message);
    }
  }

  // ---- the timeline: read only while open, at most one read in flight, newest first, a quiet skip on `invalid_args`, nothing while the window is hidden ----
  const [tl, setTl] = useState(false);
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [older, setOlder] = useState<number | null | undefined>(undefined);
  const [evError, setEvError] = useState<string | null>(null);
  const phones = usePhones(
    LOCAL_HOST,
    [...(detail?.gates ?? []).map((g) => deviceOf(g.decidedBy)), ...(audit?.rows ?? []).map(auditDevice), ...events.flatMap(eventDevices)],
    detail,
  );
  // a line that names a Task by its id alone reads with the title of the Lượt giao linked here
  const titles = new Map((detail?.tasks ?? []).map((t) => [t.id, t.title]));
  const flight = useRef<{ kind: "poll" | "older"; p: Promise<ItemEventsOk | null> } | null>(null);
  // the "Cũ hơn" button is off while a read is going (the ref is the guard, the state only draws the button)
  const [evBusy, setEvBusy] = useState(false);
  const read = (kind: "poll" | "older", args: Parameters<typeof itemEvents>[0]) => {
    const p: Promise<ItemEventsOk | null> = pollEvents(() => itemEvents(args)).finally(() => {
      if (flight.current?.p === p) {
        flight.current = null;
        setEvBusy(false);
      }
    });
    flight.current = { kind, p };
    setEvBusy(true);
    return p;
  };
  useEffect(() => {
    if (!tl || caps !== "ready") return;
    const poller = createPoller({
      setTimer: (f, ms) => setTimeout(f, ms),
      clearTimer: (h) => clearTimeout(h),
      run: async (flags) => {
        // a page of older lines in flight: this tick is skipped. A poll in flight (StrictMode's second effect) is shared.
        if (flight.current?.kind === "older") return;
        try {
          const page = await (flight.current ? flight.current.p : read("poll", { item: id, limit: 50 }));
          if (flags.stale || flags.stopped) return;
          if (page) {
            setEvents((cur) => merge(cur, eventLines(page.events)));
            setOlder((o) => (o === undefined ? (page.next ?? null) : o));
          }
          setEvError(null);
        } catch (e) {
          if (!flags.stopped) setEvError(asHostError(e).message);
        }
      },
    });
    const sync = () => (document.hidden ? poller.hide() : poller.show());
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      poller.stop();
    };
  }, [tl, id, g, caps === "ready"]); // eslint-disable-line react-hooks/exhaustive-deps
  async function moreEvents() {
    if (flight.current || typeof older !== "number") return;
    try {
      const page = await read("older", { item: id, limit: 50, before: older });
      if (page) {
        setEvents((cur) => merge(cur, eventLines(page.events)));
        setOlder(page.next ?? null);
      }
    } catch (e) {
      setEvError(asHostError(e).message);
    }
  }

  async function unlink(task: string) {
    setProblem(null);
    setHeld(null);
    setUnlinking(true);
    try {
      // unlinking a Lượt giao that waits makes the host drop its start; a list that cannot be read changes nothing
      if (requestOf(await taskWaits().catch(() => null), task)) return setHeld(task);
      await itemUnlink({ task });
      reload();
      onChanged();
    } catch (e) {
      setProblem(asHostError(e).message);
    } finally {
      setUnlinking(false);
    }
  }
  const open = (url: string) => void Promise.resolve(openLink(url)).catch((e) => setProblem(String(e)));
  const cuts = (name: string) =>
    (detail?.cut ?? [])
      .filter((c) => c === name)
      .map((c) => (
        <p key={c} data-testid={`viec-cut-${c}`} className="text-xs text-muted-foreground">
          {tr("Còn các dòng cũ hơn chưa hiện.")}
        </p>
      ));
  const otherCuts = (detail?.cut ?? []).filter((c) => !CUT_LISTS.includes(c));
  const diffTitle = detail?.tasks.find((t) => t.id === detail.diffTask)?.title ?? it.title;

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] sm:max-w-3xl" data-testid="viec-detail" {...focusBack(returnTo)}>
          <DialogHeader>
            <DialogTitle className="break-words">
              <span className="font-mono">{it.key}</span> · {it.title}
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{tr(STATUS_WORD[it.status])}</Badge>
              <span>{word(TYPE_WORD, it.type)}</span>
              {it.blocked && <Badge variant="waiting">{tr("Bị chặn")}</Badge>}
              {!detail && !error && <span>{tr("Đang đọc…")}</span>}
            </DialogDescription>
          </DialogHeader>

          {off && (
            <Alert variant="warning">
              <AlertDescription>{tr("Host chưa sẵn sàng. Trang này giữ lần đọc cuối và chưa ghi được gì.")}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="error" role="alert" data-testid="viec-detail-error">
              <AlertDescription className="break-words text-state-error">{error.message}</AlertDescription>
            </Alert>
          )}
          {problem && (
            <Alert variant="error" role="alert">
              <AlertDescription className="break-words text-state-error">{problem}</AlertDescription>
            </Alert>
          )}

          {runLeftOpen(card) && (
            <Alert variant="warning" data-testid="viec-run-left-open">
              <AlertDescription>
                {tr("Quy trình của Việc này vẫn đang chạy dù Việc đã đóng. Kết thúc giai đoạn thủ công hoặc dừng lần chạy ở màn hình Quy trình.")}
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={reload}>
              <RefreshCw data-icon="inline-start" />
              {tr("Tải lại chi tiết")}
            </Button>
            {(give.ok || give.why === "not_ready") && (
              <Button size="xs" variant="outline" data-testid="viec-detail-give" disabled={!give.ok} onClick={(e) => setGiving({ from: e.currentTarget })}>
                {tr("Giao…")}
              </Button>
            )}
            <Button size="xs" variant="outline" disabled={off} onClick={() => setLinking(true)}>
              {tr("Nối Lượt giao…")}
            </Button>
            {detail?.diffTask && (
              <Button size="xs" variant="outline" onClick={() => setReviewing(true)}>
                {tr("Xem thay đổi")}
              </Button>
            )}
          </div>

          <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{tr("Repo")}</dt>
            <dd className="break-all">{it.repo ?? tr("chưa có repo")}</dd>
            <dt className="text-muted-foreground">{tr("Ưu tiên")}</dt>
            <dd>{it.priority}</dd>
            <dt className="text-muted-foreground">{tr("Người làm")}</dt>
            <dd className="break-words">
              {assigneeWords ? (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span>{it.assignee ?? "—"}</span>
                  {assigneeWords.kind && <span className="text-muted-foreground">· {assigneeWords.kind}</span>}
                  {assigneeWords.note && <span className={assigneeWarn ? "text-state-waiting" : "text-muted-foreground"}>· {assigneeWords.note}</span>}
                </span>
              ) : (
                (it.assignee ?? "—")
              )}
            </dd>
            <dt className="text-muted-foreground">{tr("Nhãn")}</dt>
            <dd className="flex flex-wrap gap-1">
              {it.labels.length === 0
                ? "—"
                : it.labels.map((l, i) => (
                    <span key={i} className="rounded-full border px-2 break-all">
                      {l}
                    </span>
                  ))}
            </dd>
            <dt className="text-muted-foreground">{tr("Nguồn")}</dt>
            <dd className="break-all">{it.source ? [it.source.tracker, it.source.key, it.source.url].filter(Boolean).join(" · ") : "—"}</dd>
            {it.blocked && (
              <>
                <dt className="text-muted-foreground">{tr("Lý do chặn")}</dt>
                <dd className="break-words">{it.blockedReason ?? "—"}</dd>
              </>
            )}
            <dt className="text-muted-foreground">{tr("Chi phí")}</dt>
            <dd>
              {usd(card.cost.usd)} · {tr("{count} lần chạy", { count: card.cost.runs })} · {tr("ước tính")}
              {card.cost.pruned > 0 && (
                <>
                  {" "}
                  · {tr("{count} lần chạy đã bị dọn", { count: card.cost.pruned })}
                  {card.cost.prunedUsd !== undefined && ` (${usd(card.cost.prunedUsd)})`}
                </>
              )}
            </dd>
            <dt className="text-muted-foreground">{tr("Cập nhật")}</dt>
            <dd>{when(it.updatedAt)}</dd>
          </dl>
          <div className="grid gap-1">
            <h4 className="text-xs font-semibold">{tr("Mô tả")}</h4>
            <p className="text-xs break-words whitespace-pre-wrap">{it.description || tr("(không có mô tả)")}</p>
            <h4 className="mt-1 text-xs font-semibold">{tr("Tiêu chí")}</h4>
            <p className="text-xs break-words whitespace-pre-wrap">{it.criteria || tr("(không có tiêu chí)")}</p>
          </div>

          {detail && (
            <>
              <Region name={tr("Lượt giao")} cut={cuts("tasks")}>
                {detail.tasks.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa nối Lượt giao nào.")}</p>}
                {detail.tasks.map((t) => (
                  <div key={t.id} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 break-words">{t.title}</span>
                    <Badge variant="outline">{word(STATE_WORD, t.state)}</Badge>
                    <Button size="xs" variant="ghost" disabled={off || unlinking} onClick={() => void unlink(t.id)}>
                      {tr("Bỏ nối")}
                    </Button>
                    {held === t.id && (
                      <p role="alert" className="w-full break-words text-state-waiting">
                        {tr("Lượt giao này đang chờ chỗ chạy. Muốn bỏ nối thì hủy lệnh chờ ở Trang chủ.")}
                      </p>
                    )}
                  </div>
                ))}
                {detail.tasks.length > 0 && (
                  <p className="text-(length:--text-caption) text-muted-foreground">
                    {tr("Bỏ nối làm Lượt giao, chi phí và địa chỉ PR của nó rời khỏi Việc này.")}
                  </p>
                )}
              </Region>
              {/* the newest Lượt giao's folder (AC45); the host lists them newest first */}
              <ChecksPart
                key={detail.tasks[0]?.id ?? ""}
                hostId={LOCAL_HOST}
                source={detail.tasks[0] ? { task: detail.tasks[0].id } : null}
                off={off || caps !== "ready"}
                item={id}
                onSettings={onClose}
              />

              <Region name={tr("Lần chạy")} cut={cuts("runs")}>
                {detail.runs.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa có lần chạy nào.")}</p>}
                {detail.runs.map((r) => {
                  const c = runCost(r);
                  return (
                    <div key={r.id} className="grid gap-0.5 text-xs">
                      <span className="flex flex-wrap items-center gap-2">
                        <b>{tr("Lần {n}", { n: r.attempt })}</b>
                        <Badge variant="outline">{word(STATE_WORD, r.observed)}</Badge>
                        {r.outcome && <span>{word(STATE_WORD, r.outcome)}</span>}
                        <span className="text-muted-foreground">
                          {r.runtime} · {r.mode}
                        </span>
                        <span className="ml-auto" data-testid={`viec-run-cost-${r.id}`}>
                          {c.kind === "none" ? tr("Không ghi chi phí") : c.kind === "sofar" ? `${usd(c.usd)} · ${tr("tính đến nay")}` : usd(c.usd)}
                        </span>
                        {records && r.mode === "headless" && (
                          <RecordButton what={tr("Lần {n}", { n: r.attempt })} id={r.id} onOpen={(el) => openRecord(r.task, el, r.id)} />
                        )}
                      </span>
                      {r.failure && <span className="break-words text-state-error">{failureWords(tr, r.failure)}</span>}
                    </div>
                  );
                })}
              </Region>

              <Region name={tr("Plan")} cut={cuts("plans")}>
                {detail.plans.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa có Plan nào.")}</p>}
                {detail.plans.map((p) => (
                  <div key={p.id} className="grid gap-1 text-xs">
                    <span className="flex items-center gap-2">
                      <Badge variant="outline">{word(STATE_WORD, p.state)}</Badge>
                      <span className="text-muted-foreground">{when(p.createdAt)}</span>
                    </span>
                    {p.steps.map((s) => (
                      <span key={s.key} className="flex items-baseline gap-2">
                        <span className="min-w-6 font-mono text-muted-foreground">{s.key}</span>
                        <span className="min-w-0 flex-1 break-words">
                          {s.title}
                          {s.gate && <span className="text-muted-foreground"> · {tr("cần bạn duyệt")}</span>}
                        </span>
                        <span className="text-muted-foreground">{word(STATE_WORD, s.state)}</span>
                        {records && s.task && <RecordButton what={s.title} id={s.task} onOpen={(el) => openRecord(s.task!, el)} />}
                      </span>
                    ))}
                    {p.stepsCut && <span className="text-muted-foreground">{tr("Còn các bước chưa hiện.")}</span>}
                    <BeforeLink id={p.id} />
                  </div>
                ))}
              </Region>

              <Region name={tr("Gate")} cut={cuts("gates")}>
                {detail.gates.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa có gate nào.")}</p>}
                {detail.gates.map((g) => (
                  <div key={g.id} className="grid gap-0.5 text-xs">
                    <span className="flex flex-wrap items-center gap-2">
                      <b>{word(GATE_WORD, g.kind)}</b>
                      <Badge variant="outline">{word(STATE_WORD, g.state)}</Badge>
                      {g.label && <span className="break-words">{g.label}</span>}
                      {g.decidedBy && <span className="text-muted-foreground">{decidedText(g.decidedBy, null, phones)}</span>}
                    </span>
                    {g.push && (
                      <span className="grid gap-0.5 text-muted-foreground">
                        <span className="break-all">
                          {tr("Nhánh")}: {g.push.branch}
                        </span>
                        {g.push.url && (
                          <span className="break-all">
                            {tr("Địa chỉ")}: {g.push.url}
                          </span>
                        )}
                        {g.push.pushing && <span>{tr("Host đang push…")}</span>}
                        {g.push.blocked && <span className="break-words">{g.push.blocked}</span>}
                        {g.push.error && <span className="break-words text-state-error">{g.push.error}</span>}
                      </span>
                    )}
                    <BeforeLink id={g.id} />
                  </div>
                ))}
              </Region>

              <Region name={tr("Quy trình")} cut={cuts("wfruns")}>
                {detail.wfruns.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa có lần chạy quy trình nào.")}</p>}
                {detail.wfruns.map((w) => (
                  <div key={w.id} className="grid gap-0.5 text-xs">
                    <span className="flex items-center gap-2">
                      <b className="break-words">{w.name}</b>
                      <Badge variant="outline">{word(STATE_WORD, w.state)}</Badge>
                    </span>
                    {w.stages.map((s, i) => (
                      <span key={i} className="break-words text-muted-foreground">
                        {s.id}: {word(STATE_WORD, s.state)}
                      </span>
                    ))}
                    <BeforeLink id={w.id} />
                  </div>
                ))}
              </Region>

              <Region name={tr("Pull request")} cut={cuts("prs")}>
                {detail.prs.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa có pull request nào.")}</p>}
                {detail.prs.map((p, i) => (
                  <div key={i} className="flex min-w-0 items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 break-all">{p.url}</span>
                    {safeUrl(p.url) && (
                      <Button size="xs" variant="outline" onClick={() => open(p.url)}>
                        <ExternalLink data-icon="inline-start" />
                        {tr("Mở PR")}
                      </Button>
                    )}
                  </div>
                ))}
              </Region>
              {otherCuts.map((c) => (
                <p key={c} data-testid={`viec-cut-${c}`} className="text-xs text-muted-foreground">
                  {tr("Còn các dòng cũ hơn chưa hiện.")}
                </p>
              ))}
            </>
          )}

          <Region name={tr("Quyết định")}>
            {auditOff ? (
              <p className="text-xs text-muted-foreground">{tr("Host này chưa có bản ghi quyết định.")}</p>
            ) : (
              <>
                {audit && !audit.flag.tamperEvident && (
                  <Alert variant="warning" data-testid="viec-audit-flag">
                    <AlertDescription className="grid gap-0.5 text-xs">
                      <span>{tr("Bản ghi này không chống sửa được.")}</span>
                      {audit.flag.reasons.map((r, i) => (
                        <span key={i} className="break-words">
                          {r}
                        </span>
                      ))}
                    </AlertDescription>
                  </Alert>
                )}
                {auditMsg && <span className="text-xs break-words text-state-error">{auditMsg}</span>}
                {!audit && !auditMsg && <span className="text-xs text-muted-foreground">{tr("Đang đọc…")}</span>}
                {audit &&
                  (audit.rows.length === 0 ? (
                    <span className="text-xs text-muted-foreground">{tr("Chưa có quyết định nào.")}</span>
                  ) : (
                    <AuditRows rows={audit.rows} phones={phones} />
                  ))}
                {audit?.next != null && (
                  <Button size="xs" variant="ghost" className="w-fit" disabled={auditBusy} onClick={() => void moreAudit()}>
                    {tr("Thêm")}
                  </Button>
                )}
              </>
            )}
          </Region>

          <section aria-label={tr("Dòng thời gian")} className="grid gap-1.5 rounded-lg border p-2.5">
            <Button size="xs" variant="ghost" className="w-fit" aria-expanded={tl} onClick={() => setTl((v) => !v)}>
              {tr("Dòng thời gian")}
            </Button>
            {tl && (
              <>
                {evError && <span className="text-xs break-words text-state-error">{evError}</span>}
                {events.length === 0 && !evError && (
                  <span className="text-xs text-muted-foreground">{older === undefined ? tr("Đang đọc…") : tr("Chưa có dòng nào.")}</span>
                )}
                <ul className="grid gap-1">
                  {events.map((e) => (
                    <li key={e.seq} className="flex min-w-0 flex-wrap gap-x-2 text-xs">
                      <span className="font-mono text-muted-foreground">#{e.seq}</span>
                      <span className="text-muted-foreground">{when(e.ts)}</span>
                      <span className="min-w-0 flex-1 break-words">{summary(e, phones, titles)}</span>
                    </li>
                  ))}
                </ul>
                {typeof older === "number" && (
                  <Button size="xs" variant="ghost" className="w-fit" disabled={evBusy} onClick={() => void moreEvents()}>
                    {tr("Cũ hơn")}
                  </Button>
                )}
              </>
            )}
          </section>
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
      {linking && (
        <LinkDialog
          link={{ kind: "item", item: it }}
          off={off}
          onClose={() => setLinking(false)}
          onDone={() => {
            setLinking(false);
            reload();
            onChanged();
          }}
        />
      )}
      {giving && (
        <ViecGive
          card={card}
          off={off}
          onClose={() => setGiving(null)}
          // refused or not, the detail lists the Lượt giao made and the board reads again (as LinkDialog does)
          after={(id) => {
            reload();
            onChanged(id);
          }}
          returnTo={giving.from}
        />
      )}
      {reviewing && detail?.diffTask && (
        <TaskReviewDialog
          hostId={LOCAL_HOST}
          hostName={tr("Máy này")}
          task={{ id: detail.diffTask, title: diffTitle, prompt: "" }}
          onClose={() => setReviewing(false)}
        />
      )}
      {record && <RunRecord {...record} onClose={() => setRecord(null)} />}
    </>
  );
}
