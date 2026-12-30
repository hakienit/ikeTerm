import { useEffect, useRef, type ReactNode } from "react";
import { LoaderCircle, X } from "lucide-react";
import { usd } from "@/components/HostTimelineView";
import { RetryCountdown } from "@/components/RetryCountdown";
import { Kept } from "@/components/RunRecord";
import { StageChecks } from "@/components/StageChecks";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { duration } from "@/lib/checks";
import { retryLine } from "@/lib/retry";
import { conditionText, namesOf, resultText, type RunCondition } from "@/lib/condition";
import { isEngineNote, shownNote } from "@/lib/engineNote";
import { tr } from "@/lib/i18n";
import { historyOf, historyWord, nodeFacts, nodeName, outcomeWord, stateWord, whyWord, type NodeText, type NodeTry, type RunNode } from "@/lib/runGraph";
import { figure, nodeSum } from "@/lib/runCompare";
import { failureWords, visible } from "@/lib/transcript";
import { useNodeText, type useRunLines } from "@/lib/useRunNodes";
import type { WorkflowRun } from "@/lib/workflows";

const muted = "text-xs break-words text-muted-foreground";
const when = (iso: string) => new Date(iso).toLocaleString();

/** A part of the panel under its own heading. */
function Part({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold">{title}</h4>
        {more}
      </div>
      {children}
    </section>
  );
}

/** Text of a node: as it is, never as markup, what cannot be seen in it written as its code. The same block the run's record uses. */
function Plain({ label, text }: { label: string; text: NodeText }) {
  return (
    <CodeBlock role="group" aria-label={label} tabIndex={0} className="max-h-36 wrap-anywhere outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <Kept entry={{ text: visible(text.text), left: text.left, tail: text.tail === undefined ? undefined : visible(text.tail) }} />
    </CodeBlock>
  );
}

function Failed({ children, onRetry, busy, warning }: { children: ReactNode; onRetry: () => void; busy: boolean; warning?: boolean }) {
  return (
    <Alert variant={warning ? "warning" : "destructive"}>
      <AlertDescription className="grid justify-items-start gap-1.5 text-xs">
        <span className="break-words">{children}</span>
        <Button size="xs" variant="outline" disabled={busy} onClick={onRetry}>
          {tr("Thử lại")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

type Props = {
  hostId: string;
  run: WorkflowRun;
  node: RunNode;
  /** The condition of the node's stage, when it has one. */
  condition?: RunCondition;
  roles: Readonly<Record<string, string>>;
  ids: ReadonlySet<string>;
  history: ReturnType<typeof useRunLines>;
  /** The panel stands where the diagram was. */
  narrow: boolean;
  /** The host is not ready: nothing is asked of a check. */
  off: boolean;
  /** What a person can answer here: the same pieces the list puts under the stage. */
  actions: ReactNode;
  onClose: () => void;
};

/** One node of the diagram (AC20). Mount one per node: the text it reads goes when it closes. */
export function RunNodePanel({ hostId, run, node, condition, roles, ids, history, narrow, off, actions, onClose }: Props) {
  const read = useNodeText(hostId, run.id, node);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  // a narrower or wider window can take away what had the focus (the drawing goes `inert`, "Đóng khung nút" goes): it comes here, where Escape works
  useEffect(() => {
    const at = document.activeElement;
    if (at === document.body || at?.closest("[inert]")) box.current?.focus();
  }, [narrow]);
  // a pressed button can go, or be off while it reads: the focus would fall to the page, and Escape would stop working
  const pressed = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const button = pressed.current;
    if (!button || (button.isConnected && !button.disabled)) return;
    pressed.current = null;
    if (document.activeElement === document.body || document.activeElement === button) box.current?.focus();
  });

  const stage = run.stages.find((s) => s.id === node.stage);
  const checks = stage?.checks;
  const name = nodeName(tr, node, roles);
  const look = stateWord(tr, node.state);
  const tries = node.tries ?? [];
  const facts = nodeFacts(node);
  const last = tries.at(-1);
  const lost = last?.outcome === "lost" && node.state !== "succeeded";
  const reason = node.why && whyWord(tr, node.why);
  const loop =
    node.kind === "loop" &&
    [!!node.round && !!node.max && tr("Vòng {n}/{max}", { n: node.round, max: node.max }), node.role && `${tr("Người sửa")}: ${roles[node.role] ?? node.role}`]
      .filter(Boolean)
      .join(" · ");
  const missing = node.state === "running" ? tr("Chưa xong") : tr("Không rõ");
  /** A figure of all its lần chạy, as the comparison adds it up (15.3). */
  const total = (of: (t: NodeTry) => number | undefined, show: (v: number) => string) => figure(tr, nodeSum(node, of) ?? { atLeast: false }, show, missing);
  const agent = node.kind === "agent" || node.kind === "loop";
  const answer = read.answer?.state === "ok" ? read.answer : null;
  const input = read.whole ?? answer?.input;
  const rows =
    node.kind === "approval" || node.kind === "push" ? historyOf(node, run.id, [], ids) : history.lines && historyOf(node, run.id, history.lines, ids);
  const reached = node.state !== "pending" && node.state !== "skipped";
  const judged = condition && resultText(tr, condition.result);
  const wantsLines = node.kind === "agent" || node.kind === "wait" || node.kind === "loop";

  return (
    <Card
      ref={box}
      size="default"
      role="group"
      aria-label={tr("Khung của nút {name}", { name })}
      tabIndex={-1}
      data-testid="run-node-panel"
      onClickCapture={(e) => (pressed.current = (e.target as HTMLElement).closest("button"))}
      className="grid max-h-[40rem] min-w-0 grid-cols-1 content-start gap-2.5 overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex min-w-0 items-center gap-2">
        {narrow && (
          <Button size="xs" variant="outline" onClick={onClose}>
            {tr("Về sơ đồ")}
          </Button>
        )}
        <h3 className="min-w-0 flex-1 text-sm font-semibold wrap-anywhere">{name}</h3>
        <Badge variant={look.tone}>
          {look.spin && <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />}
          {look.text}
        </Badge>
        {!narrow && (
          <Button size="icon-xs" variant="ghost" aria-label={tr("Đóng khung nút")} title={tr("Đóng khung nút")} onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      {lost && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{tr("Mất liên lạc: host khởi động lại khi lần chạy còn đang đi.")}</AlertDescription>
        </Alert>
      )}
      {reason && <p className={muted}>{reason}</p>}
      {node.state === "retry" && node.retry && (
        <div>
          <p className={muted}>{retryLine(tr, node.retry)}</p>
          <p className={muted}>
            <RetryCountdown retry={node.retry} />
          </p>
        </div>
      )}
      {loop && <p className={muted}>{loop}</p>}
      {condition && judged && (
        <Part title={tr("Điều kiện")}>
          <p className="text-xs break-words">
            {conditionText(
              tr,
              condition.condition,
              namesOf(run.stages, (id) => roles[id]),
            )}
          </p>
          <p className={muted}>{judged.verdict}</p>
          {judged.read && <p className={muted}>{judged.read}</p>}
        </Part>
      )}
      {/* what the list shows beside the same buttons: a check's file the agent changed, a check that ran unfenced */}
      {(node.kind === "approval" || node.kind === "push") && <StageChecks hostId={hostId} checks={checks} off={off} />}
      {actions && <div className="overflow-hidden rounded-lg border empty:hidden [&>*]:flex-wrap [&>*]:border-t-0">{actions}</div>}

      {tries.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 text-xs">
          {[
            [tr("Bắt đầu"), facts.startedAt ? when(facts.startedAt) : tr("Không rõ")],
            [tr("Kết thúc"), facts.endedAt ? when(facts.endedAt) : missing],
            [
              // the node in the diagram says its last lần chạy's time: a sum of several says it is one
              node.attempts > 1 ? tr("Tổng thời lượng") : tr("Thời lượng"),
              total(
                (t) => t.ms,
                (ms) => duration(tr, ms),
              ),
            ],
            [tr("Chi phí"), total((t) => t.costUsd, usd)],
            [tr("Lượt"), total((t) => t.turns, String)],
          ].map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {tries.length > 0 && (
        <Part title={tr("Các lần chạy")}>
          <ul className="grid divide-y text-xs">
            {tries.map((t) => (
              <li key={t.execution} className="flex flex-wrap gap-x-2 py-1">
                <b>{[t.round > 0 && tr("Vòng {n}", { n: t.round }), tr("Lần {n}", { n: t.attempt })].filter(Boolean).join(" · ")}</b>
                <span>{outcomeWord(tr, t.outcome)}</span>
                {t.ms !== undefined && <span>{duration(tr, t.ms)}</span>}
                {t.costUsd !== undefined && <span>{usd(t.costUsd)}</span>}
                {t.turns !== undefined && <span>{tr("{n} lượt", { n: t.turns })}</span>}
              </li>
            ))}
          </ul>
          {facts.left > 0 && <p className={muted}>{tr("Các lần chạy cũ hơn không được gửi kèm.")}</p>}
        </Part>
      )}

      {node.kind === "check" && <StageChecks full hostId={hostId} checks={checks} off={off} />}
      {node.state === "pending" && <p className={muted}>{tr("Chưa tới nút này.")}</p>}

      {read.down && (
        <Failed warning busy={read.reading} onRetry={read.retry}>
          {tr("Host chưa sẵn sàng.")}
        </Failed>
      )}
      {read.error && (
        <Failed busy={read.reading} onRetry={read.retry}>
          {tr("Chưa đọc được chữ của nút: {message}", { message: visible(read.error) })}
        </Failed>
      )}
      {read.answer && !answer && (
        <Failed warning busy={read.reading} onRetry={read.retry}>
          {tr("Không hiện được chữ của nút này: chưa đọc được kho khóa để lọc.")} {tr('Nếu vẫn vậy, xem "Nơi lưu token" trong Cài đặt › Agent.')}
        </Failed>
      )}
      {read.reading && <p className={muted}>{tr("Đang đọc…")}</p>}
      {answer && (
        <>
          {(input || ((agent || node.kind === "wait") && tries.length > 0)) && (
            <Part
              title={tr("Đầu vào")}
              more={
                agent &&
                answer.input &&
                !read.whole && (
                  <Button size="xs" variant="ghost" className="ml-auto" disabled={read.reading} onClick={read.readWhole}>
                    {tr("Xem toàn bộ")}
                  </Button>
                )
              }
            >
              {input ? <Plain label={tr("Đầu vào")} text={input} /> : <p className={muted}>{tr("Không có.")}</p>}
            </Part>
          )}
          {(answer.output || (agent && tries.length > 0)) && (
            <Part title={tr("Đầu ra")}>
              {answer.output ? (
                <Plain label={tr("Đầu ra")} text={answer.output} />
              ) : (
                <p className={muted}>{node.state === "running" ? tr("Chưa có: nút đang chạy.") : tr("Không có.")}</p>
              )}
            </Part>
          )}
          {answer.failure && (
            <Part title={tr("Lỗi")}>
              <Plain label={tr("Lỗi")} text={{ ...answer.failure, text: failureWords(tr, answer.failure.text) }} />
            </Part>
          )}
          {/* the reason line above is the host's reading of its own note: not said twice */}
          {shownNote(tr, answer.note?.text, stage?.manual) && !(reason && isEngineNote(answer.note!.text, stage?.manual)) && (
            <Part title={tr("Ghi chú")}>
              <Plain label={tr("Ghi chú")} text={{ ...answer.note!, text: shownNote(tr, answer.note!.text, stage?.manual)! }} />
            </Part>
          )}
        </>
      )}

      {(wantsLines ? reached || !!rows : !!rows) && (
        <Part title={tr("Lịch sử")}>
          {wantsLines && history.error && (
            <Failed busy={history.reading} onRetry={history.retry}>
              {tr("Chưa đọc được nhật ký: {message}", { message: visible(history.error) })}
            </Failed>
          )}
          {wantsLines && (history.error ? history.reading : !history.lines) && <p className={muted}>{tr("Đang đọc…")}</p>}
          {wantsLines && history.lines && !rows?.length && <p className={muted}>{tr("Không có.")}</p>}
          {rows === "gone" ? (
            <p className={muted}>{tr("Nhật ký sự kiện của lần chạy này đã bị xóa; sơ đồ đọc từ trạng thái đã lưu.")}</p>
          ) : (
            rows && (
              <ul className="grid divide-y text-xs">
                {rows.map((row, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2 py-1">
                    <span className="font-mono">{when(row.ts)}</span>
                    <span>{historyWord(tr, row)}</span>
                  </li>
                ))}
              </ul>
            )
          )}
        </Part>
      )}
    </Card>
  );
}
