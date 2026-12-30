import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Diff, LoaderCircle } from "lucide-react";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PickSelect } from "@/components/PickSelect";
import { usd } from "@/components/HostTimelineView";
import { duration, gateOfError, reader } from "@/lib/checks";
import { hostArgs } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import {
  LIST_LIMIT,
  SEVERITIES,
  figure,
  lostTries,
  nodeSum,
  others,
  pairNodes,
  runMs,
  runTotals,
  shortTime,
  type RunCompare as Compare,
} from "@/lib/runCompare";
import { nodeName, skippedWord, stateWord, type RunNode, type RunNodes } from "@/lib/runGraph";
import { useRunNodes } from "@/lib/useRunNodes";
import { cn } from "@/lib/utils";
import { asHostError, type HostError } from "@/lib/viec";
import type { Tone, WorkflowRun } from "@/lib/workflows";

type Look = (state: string) => { label: string; tone: Tone };

/** Under this width of its box the three columns stack, and every value says whose it is. */
const STACK = "@max-lg:block @max-lg:h-auto";
const CELL = cn(STACK, "whitespace-normal align-top");

const reading = () => (
  <p role="status" className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
    <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
    {tr("Đang đọc…")}
  </p>
);

const note = (text: string, variant: "warning" | "error", retry?: () => void) => (
  <Alert variant={variant}>
    <AlertDescription>{text}</AlertDescription>
    {retry && (
      <AlertAction>
        <Button size="xs" variant="outline" onClick={retry}>
          {tr("Thử lại")}
        </Button>
      </AlertAction>
    )}
  </Alert>
);

/**
 * One ended run beside another of its workflow (section 15). Only reads: `wfrun.list`, `wfrun.get`, `wfrun.nodes` once a run and
 * `wfrun.compare`, all on the run's own host. Mount one per run.
 */
export function RunCompare({
  hostId,
  run,
  connected,
  look,
  onOpen,
  onClose,
}: {
  hostId: string;
  run: WorkflowRun;
  connected: boolean;
  look: Look;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<WorkflowRun[] | null>(null);
  const [failed, setFailed] = useState<HostError | null>(null);
  /** Why the run that was chosen is not shown: the choice is open again. */
  const [gone, setGone] = useState<string | null>(null);
  const [chosen, setChosen] = useState("");
  const [other, setOther] = useState<WorkflowRun | null>(null);
  // the run picked last: an answer about an earlier pick is dropped
  const picked = useRef("");
  const box = useRef<HTMLDivElement>(null);
  const focused = useRef(false);

  // `reader`: one read at a time, and StrictMode's second effect shares it
  const [askList] = useState(() =>
    reader(async () => {
      try {
        setList(await invoke<WorkflowRun[]>("wfrun_list", { ...hostArgs(hostId), workflow: run.workflowId, limit: LIST_LIMIT }));
        setFailed(null);
      } catch (e) {
        setFailed(asHostError(e));
      }
    }),
  );
  const readList = () => {
    setFailed(null);
    void askList(true);
  };
  useEffect(() => {
    if (connected) void askList(false);
  }, [askList, connected]);
  const down = !connected || (!!failed && gateOfError(failed.code) === "down");

  const choices = list && others(list, run.id);
  // the keyboard goes where the next thing is done: the picker, or out when there is nothing to pick
  useEffect(() => {
    if (focused.current) return;
    focused.current = !!list;
    box.current?.querySelector<HTMLElement>(list ? "[role=combobox], button" : "button")?.focus();
  }, [list]);

  const drop = (message: string) => {
    picked.current = "";
    setChosen("");
    setOther(null);
    setGone(message);
    readList();
  };
  const pick = (id: string) => {
    picked.current = id;
    setChosen(id);
    setOther(null);
    setGone(null);
    invoke<WorkflowRun>("wfrun_get", { ...hostArgs(hostId), id }).then(
      (r) => picked.current === id && setOther(r),
      (e) => picked.current === id && drop(asHostError(e).message),
    );
  };

  return (
    <div ref={box} role="region" aria-label={tr("So sánh hai lần chạy")} className="mt-2.5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!!choices?.length && (
          <>
            <span aria-hidden className="text-xs text-muted-foreground">
              {tr("So sánh với…")}
            </span>
            <PickSelect
              label={tr("So sánh với…")}
              placeholder={tr("Chọn một lần chạy đã kết thúc")}
              value={chosen}
              onChange={pick}
              options={choices.map((r) => [r.id, [shortTime(r.createdAt), tr(look(r.state).label), r.ticket].filter(Boolean).join(" · ")] as const)}
              className="w-auto max-w-full min-w-56 flex-1"
            />
          </>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>
          {tr("Đóng so sánh")}
        </Button>
      </div>
      {list && list.length >= LIST_LIMIT && (
        <p className="text-xs text-muted-foreground">
          {tr("Chỉ xét {n} lần chạy mới nhất của quy trình; lần cũ hơn không có trong danh sách.", { n: LIST_LIMIT })}
        </p>
      )}
      {down && !other && note(tr("Host chưa sẵn sàng."), "warning", connected ? readList : undefined)}
      {!down && failed && note(failed.message, "error", readList)}
      {!down && !list && !failed && reading()}
      {choices && !choices.length && (
        <p className="py-4 text-center text-sm text-muted-foreground">{tr("Chưa có lần chạy nào khác của quy trình này đã kết thúc.")}</p>
      )}
      {gone && note(gone, "error")}
      {chosen && !other && reading()}
      {other && <Compared key={other.id} hostId={hostId} run={run} other={other} connected={connected} look={look} onOpen={onOpen} onGone={drop} />}
    </div>
  );
}

function Compared({
  hostId,
  run,
  other,
  connected,
  look,
  onOpen,
  onGone,
}: {
  hostId: string;
  run: WorkflowRun;
  other: WorkflowRun;
  connected: boolean;
  look: Look;
  onOpen: (id: string) => void;
  onGone: (message: string) => void;
}) {
  const a = useRunNodes(hostId, run);
  const b = useRunNodes(hostId, other);
  const [cmp, setCmp] = useState<{ data?: Compare; old?: boolean; down?: boolean; error?: string }>({});
  const alive = useRef(false);
  const [askCompare] = useState(() =>
    reader(async () => {
      try {
        setCmp({ data: await invoke<Compare>("host_wfrun_compare", { ...hostArgs(hostId), id: run.id, with: other.id }) });
      } catch (e) {
        const { code, message } = asHostError(e);
        if (code === "host_too_old") setCmp({ old: true });
        else if (code !== "not_found") setCmp(({ data }) => (gateOfError(code) === "down" ? { data, down: true } : { data, error: message }));
        else if (alive.current) onGone(message);
      }
    }),
  );
  const ask = () => {
    setCmp(({ data }) => ({ data }));
    void askCompare(true);
  };
  useEffect(() => {
    alive.current = true;
    void askCompare(false);
    return () => void (alive.current = false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a host that is back may be a newer one: read it all again
  const was = useRef(connected);
  useEffect(() => {
    if (connected && !was.current) {
      a.refresh();
      b.refresh();
      ask();
    }
    was.current = connected;
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  if (a.old || b.old) return note(tr("Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới."), "warning");
  const down = !connected || a.down || b.down || !!cmp.down;
  const unread = a.error ?? b.error;
  const notes = (
    <>
      {down && note(tr("Host chưa sẵn sàng."), "warning")}
      {unread &&
        note(tr("Chưa đọc được sơ đồ: {message}", { message: unread }), "error", () => {
          a.refresh();
          b.refresh();
        })}
    </>
  );
  if (!a.data || !b.data)
    return (
      <>
        {notes}
        {!down && !unread && reading()}
      </>
    );
  return (
    <>
      {notes}
      {cmp.data?.changed && note(tr("Quy trình đã sửa giữa hai lần chạy"), "warning")}
      <CompareTable run={run} other={other} a={a.data} b={b.data} cmp={cmp} look={look} onOpen={onOpen} retry={() => ask()} />
    </>
  );
}

const Differs = ({ what }: { what?: string }) => (
  <div className="mt-0.5 flex items-center gap-1 text-xs font-normal text-muted-foreground">
    <Diff aria-hidden className="size-3 shrink-0" />
    {what ? tr("Khác: {what}", { what }) : tr("Khác nhau")}
  </div>
);

/** The run's own figures of one node: all its lần chạy added up (15.3). */
function Figures({ node }: { node: RunNode }) {
  const time = nodeSum(node, (t) => t.ms);
  const cost = nodeSum(node, (t) => t.costUsd);
  const turns = nodeSum(node, (t) => t.turns);
  const lost = lostTries(node);
  const rows: [string, string][] =
    time && cost && turns
      ? [
          [tr("Số lần"), `${node.attempts}${lost ? ` (${tr("{n} mất liên lạc", { n: lost })})` : ""}`],
          [tr("Thời gian"), figure(tr, time, (ms) => duration(tr, ms))],
          [tr("Chi phí"), figure(tr, cost, usd)],
          [tr("Lượt"), figure(tr, turns, String)],
        ]
      : [[tr("Thời gian, chi phí, lượt"), "—"]];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-xs">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CompareTable({
  run,
  other,
  a,
  b,
  cmp,
  look,
  onOpen,
  retry,
}: {
  run: WorkflowRun;
  other: WorkflowRun;
  a: RunNodes;
  b: RunNodes;
  cmp: { data?: Compare; old?: boolean; down?: boolean; error?: string };
  look: Look;
  onOpen: (id: string) => void;
  retry: () => void;
}) {
  const whose = [tr("Lần chạy này"), shortTime(other.createdAt)];
  const who = (i: number) => <span className="hidden text-xs text-muted-foreground @max-lg:block">{whose[i]}</span>;

  const row = (name: string, values: [ReactNode, ReactNode], differs = false, hint?: string) => (
    <TableRow role="row" key={name} className={STACK}>
      <TableHead role="rowheader" scope="row" className={CELL}>
        <div className="py-2">
          {name}
          {hint && <div className="font-normal text-muted-foreground">{hint}</div>}
          {differs && <Differs />}
        </div>
      </TableHead>
      {values.map((v, i) => (
        <TableCell role="cell" key={i} className={CELL}>
          {who(i)}
          {v}
        </TableCell>
      ))}
    </TableRow>
  );
  const group = (key: string, text: string) => (
    <TableRow role="row" key={key} className={cn(STACK, "bg-muted/50")}>
      <TableHead role="columnheader" scope="colgroup" colSpan={3} className={CELL}>
        <div className="py-1.5">{text}</div>
      </TableHead>
    </TableRow>
  );
  const ended = (r: WorkflowRun) => <Badge variant={look(r.state).tone}>{tr(look(r.state).label)}</Badge>;
  const took = (r: WorkflowRun) => figure(tr, { value: runMs(r), atLeast: false }, (ms) => duration(tr, ms));
  const cost = (n: RunNodes) => {
    const total = runTotals(n);
    return figure(tr, { value: total.costUsd, atLeast: total.atLeast }, usd);
  };

  const step = (n: RunNode | undefined, graph: RunNodes, alone: boolean, named: boolean) => {
    if (!n) return <span className="text-xs text-muted-foreground">{tr("Không có bước này")}</span>;
    const state = stateWord(tr, n.state);
    return (
      <div className="flex flex-col items-start gap-1">
        {alone && <span className="text-xs text-muted-foreground">{tr("Chỉ có ở lần chạy này")}</span>}
        {named && <span>{nodeName(tr, n, graph.roles)}</span>}
        <Badge variant={state.tone} className="h-auto whitespace-normal">
          {skippedWord(tr, n)}
        </Badge>
        <Figures node={n} />
      </div>
    );
  };

  const steps = pairNodes(a, b).flatMap((pair, i, pairs) => {
    const node = (pair.a ?? pair.b)!;
    const own = nodeName(tr, node, pair.a ? a.roles : b.roles);
    const both = !!pair.a && !!pair.b;
    const named = both && nodeName(tr, pair.b!, b.roles) !== own;
    const what = both
      ? [pair.a!.state !== pair.b!.state && tr("trạng thái"), pair.a!.attempts !== pair.b!.attempts && tr("số lần")].filter(Boolean).join(", ")
      : "";
    const head = node.stage !== (pairs[i - 1]?.a ?? pairs[i - 1]?.b)?.stage;
    const title = run.stages.find((s) => s.id === node.stage)?.name ?? other.stages.find((s) => s.id === node.stage)?.name ?? node.stage;
    return [
      head && group(`stage:${pair.id}`, tr("Giai đoạn: {name}", { name: title })),
      <TableRow role="row" key={`node:${pair.id}`} className={STACK} data-node={pair.id}>
        <TableHead role="rowheader" scope="row" className={CELL}>
          <div className="py-2">
            {own}
            {what && <Differs what={what} />}
          </div>
        </TableHead>
        <TableCell role="cell" className={CELL}>
          {who(0)}
          {step(pair.a, a, !both, named)}
        </TableCell>
        <TableCell role="cell" className={CELL}>
          {who(1)}
          {step(pair.b, b, !both, named)}
        </TableCell>
      </TableRow>,
    ];
  });

  const found = cmp.data;
  return (
    <div className="@container">
      <div
        role="region"
        aria-label={tr("Bảng so sánh")}
        tabIndex={0}
        className="max-h-[70vh] overflow-auto rounded-lg border outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Table role="table" containerClassName="overflow-visible" className="@max-lg:block">
          <TableHeader role="rowgroup" className="bg-card @max-lg:block @lg:sticky @lg:top-0 @lg:z-10">
            <TableRow role="row" className={STACK}>
              <TableHead role="columnheader" scope="col" className={CELL}>
                <div className="py-2">
                  {tr("Bước")}
                  <div className="font-normal text-muted-foreground">{tr("Thời gian của một bước là tổng mọi lần chạy.")}</div>
                </div>
              </TableHead>
              <TableHead role="columnheader" scope="col" className={CELL}>
                <div className="py-2">{whose[0]}</div>
              </TableHead>
              <TableHead role="columnheader" scope="col" aria-label={whose[1]} className={CELL}>
                <div className="flex flex-wrap items-center gap-2 py-2">
                  {whose[1]}
                  <Button size="xs" variant="outline" aria-label={tr("Mở lần chạy này: {time}", { time: whose[1] })} onClick={() => onOpen(other.id)}>
                    {tr("Mở lần chạy này")}
                  </Button>
                </div>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="@max-lg:block">
            {group("run", tr("Cả lần chạy"))}
            {row(tr("Kết thúc"), [ended(run), ended(other)], run.state !== other.state)}
            {row(tr("Nhánh"), [run.trace.branch ?? tr("Không rõ"), other.trace.branch ?? tr("Không rõ")])}
            {row(tr("Commit"), [run.trace.commit ?? tr("Không rõ"), other.trace.commit ?? tr("Không rõ")])}
            {row(tr("Thời gian"), [took(run), took(other)], false, tr("Gồm cả thời gian chờ bạn."))}
            {row(tr("Chi phí"), [cost(a), cost(b)])}
            {found ? (
              SEVERITIES.map((s) =>
                row(tr("Lỗi {level}", { level: s }), [found.findings[s], found.withFindings[s]], found.findings[s] !== found.withFindings[s]),
              )
            ) : (
              <TableRow role="row" className={STACK}>
                <TableHead role="rowheader" scope="row" className={CELL}>
                  <div className="py-2">{tr("Lỗi theo mức")}</div>
                </TableHead>
                <TableCell role="cell" colSpan={2} className={cn(CELL, "text-xs text-muted-foreground")}>
                  {cmp.old
                    ? tr("Host này chưa đếm được lỗi và chưa biết quy trình có bị sửa hay không. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")
                    : cmp.error
                      ? note(cmp.error, "error", retry)
                      : cmp.down
                        ? tr("Không rõ")
                        : tr("Đang đọc…")}
                </TableCell>
              </TableRow>
            )}
            {steps}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
