import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { shownNote } from "@/lib/engineNote";
import type { Extension, ExtPermissions } from "@/lib/extensions";
import { ChevronRight, LoaderCircle, Plus } from "lucide-react";
import { RetryCountdown } from "@/components/RetryCountdown";
import { confirmDialog } from "@/components/ConfirmHost";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PushGateDialog } from "@/components/PushGateDialog";
import { PickSelect } from "@/components/PickSelect";
import { RunCanvas } from "@/components/RunCanvas";
import { RunCompare } from "@/components/RunCompare";
import { Segmented } from "@/components/ui/segmented";
import { SandboxWarning } from "@/components/SandboxGuard";
import { AutomaticStopBanner } from "@/components/AutomaticStopBanner";
import { stoppedBySwitch, stoppedCount, words as stopWords } from "@/lib/automaticStop";
import { RunExtensionPanels } from "@/components/ExtensionPanel";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { RetryCostLine } from "@/components/RetryCostLine";
import { CheckFixNote, PassedOverNote, StageChecks } from "@/components/StageChecks";
import { PUSH_FOOT, pushOpen, pushStatus } from "@/lib/pushGate";
import { useWorkflowRuns } from "@/lib/useWorkflowRuns";
import { useHasRecords } from "@/lib/useTranscript";
import { RecordButton, RunRecord, type RecordAt } from "@/components/RunRecord";
import { LEAST_BUSY, pickedText, useLeastBusy } from "@/lib/leastBusy";
import {
  DEFAULT_SECONDS,
  DEFAULT_TURNS,
  agentsFor,
  commandLines,
  currentStage,
  parseRunSettings,
  RUN_SETTINGS_KEY,
  howShort,
  levelOf,
  loopRows,
  type LoopRow,
  progress,
  resumable,
  resumeFrom,
  runKey,
  settingsArgs,
  settingsErrors,
  settingsOf,
  waitingFor,
  LOCAL_HOST,
  type AgainRun,
  type ConnState,
  type HostRun,
  type RunSettings,
  type RunStage,
  type RunStartOptions,
  type StartedWith,
  type RunState,
  stateLook,
  type Tone,
  type WorkflowRun,
  type WorkflowSummary,
} from "@/lib/workflows";
import { LEVELS, RunSettingsFields } from "@/components/RunSettingsFields";
import { basename } from "@/lib/worktrees";
import { cn } from "@/lib/utils";
import { readable, unreadable } from "@/lib/framework";

const STATE_LABEL = {
  pending: "Chưa tới",
  running: "Đang chạy",
  succeeded: "Xong",
  failed: "Hỏng",
  skipped: "Đã bỏ qua",
  cancelled: "Đã hủy",
  defects_left: "Còn lỗi chặn",
} as const;
const STATE_TONE: Record<keyof typeof STATE_LABEL, Tone> = {
  pending: "outline",
  running: "busy",
  succeeded: "busy",
  failed: "error",
  skipped: "outline",
  cancelled: "outline",
  defects_left: "error",
};
const RUN_LABEL: Record<RunState, string> = { running: "Đang chạy", done: "Xong", failed: "Hỏng", cancelled: "Đã hủy" };
const RUN_TONE: Record<RunState, Tone> = { running: "busy", done: "busy", failed: "error", cancelled: "outline" };
const DOT: Record<Tone, string> = { waiting: "bg-state-waiting", busy: "bg-state-busy", error: "bg-state-error", outline: "bg-muted-foreground/50" };

const stepLook = (state: string) => stateLook(state, STATE_LABEL, STATE_TONE);
const runLook = (state: string) => stateLook(state, RUN_LABEL, RUN_TONE);

const when = (iso: string) => new Date(iso).toLocaleString();

/** "Đang chạy" turns: running and done share a colour, and this tells them apart without it. */
const spin = (running: boolean) => running && <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />;

/** The bar of a run: one cell per stage, coloured by how that stage ended. */
function Bar({ run, waiting }: { run: WorkflowRun; waiting: boolean }) {
  const cur = currentStage(run);
  return (
    <div className="mt-2 flex gap-0.5" aria-hidden>
      {run.stages.map((s) => (
        <span
          key={s.id}
          className={cn(
            "h-1.5 flex-1 rounded-full",
            // passed over is done, as in the count beside the bar
            s.state === "succeeded" || s.passedOver
              ? "bg-state-busy"
              : s.state === "failed" || s.state === "defects_left"
                ? "bg-state-error"
                : cur?.id === s.id
                  ? waiting
                    ? "bg-state-waiting"
                    : "bg-state-busy/55"
                  : "bg-border",
          )}
        />
      ))}
    </div>
  );
}

export function WorkflowRunsView({
  fw,
  ready,
  repos,
  epoch,
  target,
}: {
  fw: Framework;
  ready: boolean;
  repos: string[];
  epoch: number;
  /** A run to show open when the view comes up (from Home). It moves no focus, so none lands on a decision button. */
  target?: { hostId: string; run: string };
}) {
  const w = useWorkflowRuns(fw, ready, epoch);
  const recordHost = w.detail?.hostId ?? LOCAL_HOST;
  const records = useHasRecords(recordHost, w.hosts.find((h) => h.id === recordHost)?.state.state === "connected", epoch);
  // what it was opened with stays: a fix loop gives a step a new Task under an open dialog
  const [record, setRecord] = useState<RecordAt | null>(null);
  const [view, setView] = useState<"list" | "graph">("list");
  /** The run whose comparison is open, by its key. */
  const [comparing, setComparing] = useState<string | null>(null);
  // set when the comparison is left: the keyboard goes back to the button that opens it
  const toCompare = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  /** The stage box the record was opened from: the focus stays in it when the button is gone at the close. */
  const recordStage = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (target) w.select(target.hostId, target.run);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [starting, setStarting] = useState(false);
  const [deleting, setDeleting] = useState<HostRun | null>(null);
  const [resuming, setResuming] = useState<HostRun | null>(null);
  const [again, setAgain] = useState<AgainRun | null>(null);
  const [pushing, setPushing] = useState<{ hostId: string; id: string } | null>(null);
  if (w.supported === null) return null;
  if (!w.supported && w.hosts.length === 1)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{tr("Host này chưa hỗ trợ quy trình")}</EmptyTitle>
          <EmptyDescription>{tr("Cập nhật host của ikeTerm (khởi động lại ứng dụng) để chạy quy trình.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  // a gate counts while its run goes on: the host settles the gates of a run that ended, and the list may not know yet
  const going = new Set(w.runs.filter((r) => r.state === "running").map((r) => runKey(r.hostId, r.id)));
  const waitingRuns = new Set(
    w.hosts.flatMap((h) =>
      w
        .gatesOf(h.id)
        .filter((g) => g.kind === "stage" && g.run && going.has(runKey(h.id, g.run)) && (g.push ? pushOpen(g) : g.state === "pending"))
        .map((g) => runKey(h.id, g.run!)),
    ),
  );
  const several = w.hosts.length > 1;
  const hostName = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (w.hosts.find((h) => h.id === id)?.name ?? id));
  const removeUnreadable = async (hostId: string, x: { id: string; name: string }) => {
    const ok = await confirmDialog(
      tr("Xóa quy trình “{name}” trên {host}? Quy tắc cột, monitor và cách dùng quy trình nêu tên nó sẽ không chạy được nữa. Không hoàn tác được.", {
        name: x.name,
        host: hostName(hostId),
      }),
      { kind: "warning", okLabel: tr("Xóa") },
    );
    // its row, and the button that had the focus, go: the focus stays on the page; after the dialog has put it back
    if (ok && (await w.removeWorkflow(hostId, x.id))) setTimeout(() => root.current?.focus(), 0);
  };
  const roleName = (id: string) => fw.roles.find((r) => r.id === id)?.name ?? id;
  const run = w.detail;
  // another run was picked, or this one runs again: the comparison starts closed
  if (comparing && run && (comparing !== runKey(run.hostId, run.id) || run.state === "running")) setComparing(null);
  const compareOn = !!run && comparing === runKey(run.hostId, run.id) && run.state !== "running";
  const openRecord = (task: string, el: HTMLElement) => {
    recordStage.current = el.closest("[data-stage]");
    setRecord({ hostId: recordHost, hostName: hostName(recordHost), task, back: el });
  };
  const closeRecord = () => {
    const back = record?.back;
    setRecord(null);
    // gone while the dialog was open: its row moved into the closed fold, or its step has no Task yet. The dialog cannot give the focus back then
    setTimeout(() => {
      if (!back?.isConnected) (recordStage.current?.querySelector<HTMLElement>("[data-loop-fold]") ?? recordStage.current)?.focus();
    });
  };
  const waits = run ? waitingFor(run, w.gatesOf(run.hostId)) : [];

  /** What a person does at a stage. The list puts it under the stage, the diagram in the panel of the node: one way to answer, in both. */
  const stageActions = (s: RunStage) => {
    const gate = waits.find((x) => x.kind === "gate" && x.stage === s.id);
    const manual = waits.some((x) => x.kind === "stage_done" && x.stage === s.id);
    // a push gate is read and approved in its dialog, never from the inline buttons; a settled one (done, rejected) stays in view
    const pushGate = run && w.gatesOf(run.hostId).find((g) => g.kind === "stage" && g.run === run.id && g.stage === s.id && g.push);
    const pushState = pushGate ? pushStatus(pushGate) : null;
    const pushWaits = waits.some((x) => x.kind === "push" && x.stage === s.id);
    return {
      waiting: !!(gate || manual || pushWaits),
      gateId: gate?.kind === "gate" ? gate.gate : undefined,
      pushId: pushGate?.id,
      gate: gate?.kind === "gate" && (
        <div className="flex items-center gap-2 rounded-b-lg border-t border-state-waiting/35 bg-state-waiting/8 px-2.5 py-2 text-xs">
          <span>
            {tr("Giai đoạn này cần bạn duyệt trước khi đi tiếp:")} {gate.label && <b>{gate.label}</b>}
            <CheckFixNote fix={w.gatesOf(run!.hostId).find((g) => g.id === gate.gate)?.checkFix} />
            <PassedOverNote stages={w.gatesOf(run!.hostId).find((g) => g.id === gate.gate)?.passedOver} />
          </span>
          <span className="ml-auto flex gap-1.5">
            <Button size="xs" variant="outline" onClick={() => void w.decide(run?.hostId ?? LOCAL_HOST, gate.gate, false)}>
              {tr("Từ chối")}
            </Button>
            <Button size="xs" onClick={() => void w.decide(run?.hostId ?? LOCAL_HOST, gate.gate, true)}>
              {tr("Duyệt")}
            </Button>
          </span>
        </div>
      ),
      push: pushGate && pushState && (
        <div
          data-testid="push-gate-footer"
          className={cn(
            "flex items-center gap-2 rounded-b-lg border-t px-2.5 py-2 text-xs",
            pushWaits ? "border-state-waiting/35 bg-state-waiting/8" : "border-border",
          )}
        >
          <span className={cn(pushState === "failed" && "text-state-error")} data-testid="push-gate-status">
            {tr(PUSH_FOOT[pushState])}
            {pushGate.push?.ci && pushWaits && ` · ${tr("có file CI")}`}
          </span>
          {w.gatesStale(run!.hostId) && (
            <span className="text-state-waiting" data-testid="push-gate-stale">
              {tr("Chưa đọc được gate mới nhất; đây là lần đọc trước.")}
            </span>
          )}
          <Button
            size="xs"
            variant={pushState === "pending" ? "default" : "outline"}
            className="ml-auto"
            onClick={() => setPushing({ hostId: run!.hostId, id: pushGate.id })}
          >
            {pushState === "pending" || pushState === "blocked" ? tr("Xem và duyệt push") : tr("Xem push")}
          </Button>
        </div>
      ),
      manual: manual && run && <ManualFooter onDone={(ok, note) => void w.stageDone(run, s.id, ok, note)} />,
    };
  };

  const stage = (s: RunStage, n: number) => {
    const at = stageActions(s);
    // the Tasks of a fix loop that no step row opens (IKE-389); the host sends no state for them, so their dot claims none
    const loop = records ? loopRows(s) : { now: [], before: [] };
    const loopRow = (r: LoopRow) => {
      const who = r.role === undefined ? tr("Người sửa") : roleName(r.role);
      const round = r.fix ? tr("Vòng sửa {count}", { count: r.fix }) : tr("Lần đầu");
      return (
        <div key={r.task} className="flex items-baseline gap-2 py-1 text-xs">
          <span className={cn("size-2 shrink-0 translate-y-px rounded-full", DOT.outline)} />
          <span className="min-w-28 font-medium">{who}</span>
          <span className="flex-1 text-muted-foreground">{round}</span>
          <RecordButton what={`${who} · ${round}`} id={r.task} onOpen={(el) => openRecord(r.task, el)} />
        </div>
      );
    };
    return (
      <div
        key={s.id}
        data-testid={`run-stage-${s.id}`}
        data-stage
        tabIndex={-1}
        className={cn("mt-2.5 rounded-lg border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/50", at.waiting && "border-state-waiting/55")}
      >
        <div className="flex items-center gap-2 px-2.5 py-2 text-sm">
          <span className="grid size-[18px] place-items-center rounded-full border text-(length:--text-2xs) text-muted-foreground">{n}</span>
          <span className="font-semibold">{s.name}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {s.manual && <Badge variant="outline">{tr("Bước tay")}</Badge>}
            {s.round > 0 && <Badge variant="outline">{tr("Vòng sửa {count}", { count: s.round })}</Badge>}
            <Badge variant={at.waiting ? "waiting" : stepLook(s.state).tone}>
              {spin(!at.waiting && s.state === "running")}
              {at.waiting ? tr("Chờ bạn") : s.passedOver ? tr("Đã bỏ qua (điều kiện không đúng)") : tr(stepLook(s.state).label)}
            </Badge>
          </span>
        </div>
        {(s.steps.length > 0 || shownNote(tr, s.note, s.manual) || (records && !!s.checkFixes?.length)) && (
          <div className="border-t px-2.5 py-1.5">
            {s.steps.map((p) => (
              <div key={p.id} className="flex items-baseline gap-2 py-1 text-xs">
                <span className={cn("size-2 shrink-0 translate-y-px rounded-full", DOT[p.retry ? "outline" : stepLook(p.state).tone])} />
                <span className="min-w-28 font-medium">{roleName(p.role)}</span>
                <span className="flex-1 text-muted-foreground">
                  {p.retry ? (
                    <>
                      {tr("Chờ thử lại")} · <RetryCountdown retry={p.retry} />
                    </>
                  ) : (
                    (shownNote(tr, p.note, s.manual) ?? tr(stepLook(p.state).label))
                  )}
                </span>
                {records && p.task && <RecordButton what={roleName(p.role)} id={p.task} onOpen={(el) => openRecord(p.task!, el)} />}
              </div>
            ))}
            {loop.now.map(loopRow)}
            {records &&
              s.checkFixes?.map((task, i) => {
                const round = tr("Sửa kiểm tra {n}", { n: i + 1 });
                return (
                  <div key={task} className="flex items-baseline gap-2 py-1 text-xs">
                    <span className={cn("size-2 shrink-0 translate-y-px rounded-full", DOT.outline)} />
                    <span className="min-w-28 font-medium">{tr("Người sửa")}</span>
                    <span className="flex-1 text-muted-foreground">{round}</span>
                    <RecordButton what={`${tr("Người sửa")} · ${round}`} id={task} onOpen={(el) => openRecord(task, el)} />
                  </div>
                );
              })}
            {loop.before.length > 0 && (
              <Collapsible key={run && runKey(run.hostId, run.id)}>
                <CollapsibleTrigger
                  data-loop-fold
                  className="group flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 text-left text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
                  {tr("Các vòng trước ({count})", { count: loop.before.length })}
                </CollapsibleTrigger>
                <CollapsibleContent>{loop.before.map(loopRow)}</CollapsibleContent>
              </Collapsible>
            )}
            {shownNote(tr, s.note, s.manual) && <p className="py-1 text-xs text-muted-foreground">{shownNote(tr, s.note, s.manual)}</p>}
          </div>
        )}
        {run && (
          <StageChecks
            key={runKey(run.hostId, run.id)}
            hostId={run.hostId}
            checks={s.checks}
            off={w.hosts.find((h) => h.id === run.hostId)?.state.state !== "connected"}
          />
        )}
        {at.gate}
        {at.push}
        {at.manual}
      </div>
    );
  };

  return (
    <div ref={root} tabIndex={-1} className="flex flex-col gap-3 outline-none" data-testid="workflow-runs">
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground">
          {tr("{count} lần chạy", { count: w.runs.length })}
          {waitingRuns.size > 0 && ` · ${tr("{count} đang chờ bạn", { count: waitingRuns.size })}`}
        </span>
        {w.hosts.slice(1).map((h) => (
          <HostChip key={h.id} name={h.name} state={h.state} onRetry={() => w.reconnect(h.id)} />
        ))}
        <Button
          size="sm"
          className="ml-auto"
          disabled={w.hosts.every((h) => readable(w.workflowsOf(h.id)).length === 0 && !w.needsFramework.includes(h.id))}
          onClick={() => setStarting(true)}
        >
          <Plus />
          {tr("Chạy trên host")}
        </Button>
      </div>
      {w.hosts
        .filter((h) => h.state.state === "connected")
        .map((h) => (
          <AutomaticStopBanner key={h.id} hostId={h.id} refresh={`${epoch}|${stoppedCount(w.runs)}`} label={several ? hostName(h.id) : undefined} />
        ))}
      {w.error && <Alert variant="destructive">{w.error}</Alert>}
      {w.hosts
        .filter((h) => h.state.state === "connected")
        .flatMap((h) =>
          w
            .workflowsOf(h.id)
            .filter(unreadable)
            .map((x) => (
              <Alert key={`${h.id}/${x.id}`} variant="warning" data-testid="unreadable-workflow">
                <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 break-words">
                    {tr("{host}: phiên bản này chưa đọc được quy trình “{name}” nên không chạy hay sửa được.", { host: hostName(h.id), name: x.name })}
                    {x.extension && ` ${tr("Quy trình đến từ một phần mở rộng: gỡ phần mở rộng để xóa.")}`}
                  </span>
                  {!x.extension && (
                    <Button
                      size="xs"
                      variant="outline"
                      aria-label={tr("Xóa quy trình “{name}” trên {host}", { name: x.name, host: hostName(h.id) })}
                      onClick={() => void removeUnreadable(h.id, x)}
                    >
                      {tr("Xóa")}
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            )),
        )}
      {w.runs.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Chưa có lần chạy nào")}</EmptyTitle>
            <EmptyDescription>{tr("Chạy một quy trình để thấy các giai đoạn và bước ở đây.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid grid-cols-[minmax(230px,330px)_1fr] items-start gap-4">
          <div className="grid min-w-0 grid-cols-1 gap-1.5">
            {w.runs.map((r) => {
              const key = runKey(r.hostId, r.id);
              const waiting = waitingRuns.has(key);
              const full = run && runKey(run.hostId, run.id) === key ? run : r;
              const p = progress(full);
              const how = howShort(full.settings);
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={r.hostId === LOCAL_HOST ? `run-${r.id}` : `run-${key}`}
                  onClick={() => w.select(r.hostId, r.id)}
                  className={cn(
                    "rounded-lg border bg-card p-2.5 text-left",
                    w.selected && runKey(w.selected.hostId, w.selected.id) === key && "border-primary",
                    waiting && "border-state-waiting/55 bg-state-waiting/5",
                  )}
                >
                  <span className="flex items-center gap-2 text-sm">
                    <span className={cn("size-2 shrink-0 rounded-full", DOT[waiting ? "waiting" : runLook(r.state).tone])} />
                    <span className="truncate font-semibold">{r.name}</span>
                    <Badge variant={waiting ? "waiting" : runLook(r.state).tone} className="ml-auto shrink-0">
                      {spin(!waiting && r.state === "running")}
                      {waiting ? tr("Chờ bạn") : tr(runLook(r.state).label)}
                    </Badge>
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {when(r.createdAt)}
                    {several && (
                      <Badge variant="outline" className="ml-auto font-normal" data-testid="run-host">
                        {hostName(r.hostId)}
                      </Badge>
                    )}
                  </span>
                  {stoppedBySwitch(full) && (
                    <span className="mt-0.5 block text-(length:--text-2xs) text-muted-foreground" data-testid="run-stopped-by-switch">
                      {stopWords(tr).runLine}
                    </span>
                  )}
                  {full.stages.length > 0 && <Bar run={full} waiting={waiting} />}
                  {(p.total > 0 || how) && (
                    <span className="mt-0.5 block text-(length:--text-2xs) text-muted-foreground" data-testid="run-row-how">
                      {[
                        ...(how
                          ? [
                              how.level === "custom"
                                ? tr("Tùy chỉnh")
                                : how.level === "default"
                                  ? tr("Mặc định")
                                  : tr(LEVELS.find((l) => l[0] === how.level)![1]),
                            ]
                          : []),
                        ...(how?.model ? [how.model] : []),
                        ...(p.total > 0 ? [tr("Giai đoạn {done}/{total}", { done: p.done, total: p.total })] : []),
                      ].join(" · ")}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="min-w-0">
            {!run ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr("Chọn một lần chạy để xem các giai đoạn.")}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-32">
                    <h2 className="truncate text-base font-semibold" title={run.name}>
                      {run.name}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {several && `${hostName(run.hostId)} · `}
                      {run.ticket && `${run.ticket} · `}
                      {when(run.createdAt)}
                    </p>
                    {stoppedBySwitch(run) && (
                      <p className="text-xs text-muted-foreground" data-testid="run-stopped-by-switch">
                        {stopWords(tr).runLine}
                      </p>
                    )}
                  </div>
                  {!compareOn && run.state !== "running" && (
                    <Button
                      size="sm"
                      variant="outline"
                      ref={(el) => {
                        if (el && toCompare.current) {
                          toCompare.current = false;
                          el.focus();
                        }
                      }}
                      onClick={() => setComparing(runKey(run.hostId, run.id))}
                    >
                      {tr("So sánh với…")}
                    </Button>
                  )}
                  {!compareOn && (
                    <Segmented
                      label={tr("Cách xem lần chạy")}
                      value={view}
                      onChange={setView}
                      options={[
                        ["list", tr("Danh sách")],
                        ["graph", tr("Sơ đồ")],
                      ]}
                    />
                  )}
                  {run.state === "running" && (
                    <Button size="sm" variant="outline" className="ml-auto text-state-error" onClick={() => void w.cancel(run)}>
                      {tr("Hủy lần chạy")}
                    </Button>
                  )}
                  {run.state !== "running" && (
                    <span className="ml-auto flex flex-wrap justify-end gap-1.5">
                      {resumable(run) && (
                        <Button size="sm" onClick={() => setResuming(run)}>
                          {run.failedChecks?.length ? tr("Chạy lại kiểm tra giai đoạn") : tr("Chạy tiếp từ bước hỏng")}
                        </Button>
                      )}
                      {run.state !== "done" && (
                        <Button size="sm" variant="outline" onClick={() => void w.again(run).then((a) => a && setAgain(a))}>
                          {tr("Chạy lại từ đầu")}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="text-state-error" onClick={() => setDeleting(run)}>
                        {tr("Xóa lần chạy")}
                      </Button>
                    </span>
                  )}
                </div>
                {compareOn ? (
                  <RunCompare
                    key={runKey(run.hostId, run.id)}
                    hostId={run.hostId}
                    run={run}
                    connected={w.hosts.find((h) => h.id === run.hostId)?.state.state === "connected"}
                    look={runLook}
                    onOpen={(id) => {
                      toCompare.current = true;
                      setComparing(null);
                      w.select(run.hostId, id);
                    }}
                    onClose={() => {
                      toCompare.current = true;
                      setComparing(null);
                    }}
                  />
                ) : (
                  <>
                    <HowRan s={run.settings} />
                    {(() => {
                      const ext = w.workflowsOf(run.hostId).find((x) => x.id === run.workflowId)?.extension;
                      return ext ? (
                        <RunExtensionPanels
                          hostId={run.hostId}
                          extension={ext}
                          run={run.id}
                          stamp={`${run.state}/${JSON.stringify(run.stages.map((x) => x.steps.map((p) => p.state)))}`}
                        />
                      ) : null;
                    })()}
                    <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                      {run.trace.branch && (
                        <span className="rounded-lg border px-2">
                          {tr("nhánh")} <b className="font-mono font-medium text-foreground">{run.trace.branch}</b>
                        </span>
                      )}
                      {run.trace.commit && (
                        <span className="rounded-lg border px-2">
                          commit <b className="font-mono font-medium text-foreground">{run.trace.commit}</b>
                        </span>
                      )}
                      {run.trace.mr && (
                        <span className="rounded-lg border px-2">
                          MR <b className="font-mono font-medium text-foreground">{run.trace.mr}</b>
                        </span>
                      )}
                      {run.trace.liveTest && (
                        <span className="rounded-lg border px-2">
                          live test <b className="font-medium text-foreground">{run.trace.liveTest}</b>
                        </span>
                      )}
                    </div>
                    {run.trace.report && <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">{run.trace.report}</p>}
                    {view === "list" ? (
                      run.stages.map((s, i) => stage(s, i + 1))
                    ) : (
                      <div className="mt-2.5">
                        <RunCanvas
                          key={runKey(run.hostId, run.id)}
                          hostId={run.hostId}
                          run={run}
                          off={w.hosts.find((h) => h.id === run.hostId)?.state.state !== "connected"}
                          actions={(node) => {
                            const s = run.stages.find((x) => x.id === node.stage);
                            const at = s && stageActions(s);
                            // a node answers for its own gate only: a stage can have had another
                            if (node.kind === "approval") return node.gate && node.gate.id === at?.gateId ? at.gate : null;
                            if (node.kind === "push") return node.gate && node.gate.id === at?.pushId ? at.push : null;
                            return node.kind === "wait" ? at?.manual : null;
                          }}
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {pushing && (
        <PushGateDialog
          gate={w.gateOf(pushing.hostId, pushing.id)}
          hostName={hostName(pushing.hostId)}
          remote={pushing.hostId !== LOCAL_HOST}
          ready={w.hosts.find((h) => h.id === pushing.hostId)?.state.state === "connected"}
          actions={{
            decide: (g, approve) => w.decidePush(pushing.hostId, g, approve),
            edit: (id, title, body, branch) => w.pushEdit(pushing.hostId, id, title, body, branch),
            retry: (id) => w.pushRetry(pushing.hostId, id),
          }}
          onClose={() => setPushing(null)}
        />
      )}
      {deleting && (
        <Dialog open onOpenChange={(o) => !o && setDeleting(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{tr("Xóa lần chạy?")}</DialogTitle>
              <DialogDescription>
                {tr("Lần chạy này, các Task, kết quả của các bước và chữ trong đề xuất đã tạo ra nó sẽ bị xóa khỏi host. Không hoàn tác được.")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                {tr("Hủy")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  const target = deleting;
                  setDeleting(null);
                  void w.remove(target);
                }}
              >
                {tr("Xóa")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {resuming && (
        <ResumeDialog run={resuming} roleName={roleName} onClose={() => setResuming(null)} onResume={() => w.resume(resuming).then(() => setResuming(null))} />
      )}
      {again && (
        <StartDialog
          again={again}
          fw={fw}
          repos={repos}
          hosts={w.hosts}
          workflowsOf={w.workflowsOf}
          needsFramework={w.needsFramework}
          onImport={w.importFramework}
          error={w.error}
          onClose={() => setAgain(null)}
          onStart={async (hostId, id, task, cwd, o) => {
            const r = await w.start(hostId, id, task, cwd, { ...o, ticket: again.ticket || undefined });
            if (r) setAgain(null);
          }}
        />
      )}
      {starting && (
        <StartDialog
          fw={fw}
          repos={repos}
          hosts={w.hosts}
          workflowsOf={w.workflowsOf}
          needsFramework={w.needsFramework}
          onImport={w.importFramework}
          error={w.error}
          onClose={() => setStarting(false)}
          onStart={async (hostId, id, task, cwd, o) => {
            const r = await w.start(hostId, id, task, cwd, o);
            if (r) setStarting(false);
          }}
        />
      )}
      {record && <RunRecord {...record} onClose={closeRecord} />}
    </div>
  );
}

/** Where the connection to a remote host is: one chip in the bar, with a button to try again when it will not on its own. */
export function HostChip({ name, state, onRetry }: { name: string; state: ConnState; onRetry: () => void }) {
  const text =
    state.state === "connected"
      ? tr("nối được")
      : state.state === "connecting"
        ? tr("đang nối")
        : state.state === "lost"
          ? tr("mất kết nối, đang nối lại")
          : state.state === "retrying"
            ? tr("chưa nối được, thử lại sau {n} giây", { n: state.seconds ?? 0 })
            : tr("không nối được");
  const detail = state.error ?? state.message;
  return (
    <span className="flex items-center gap-1" data-testid="host-chip" title={detail}>
      <Badge variant={state.state === "connected" ? "busy" : state.state === "failed" ? "error" : "waiting"}>
        {name}: {text}
      </Badge>
      {(state.state === "failed" || state.state === "retrying") && (
        <Button size="xs" variant="ghost" aria-label={`${tr("Nối lại")} ${name}`} onClick={onRetry}>
          {tr("Nối lại")}
        </Button>
      )}
    </span>
  );
}

/** The confirm before a run goes on from its failed step (IKE-233): what runs again, how, and what is still in the folder. */
function ResumeDialog({
  run,
  roleName,
  onClose,
  onResume,
}: {
  run: HostRun;
  roleName: (id: string) => string;
  onClose: () => void;
  onResume: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const from = resumeFrom(run);
  if (!from) return null;
  const { stage, steps } = from;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr("Chạy tiếp lần chạy này?")}</DialogTitle>
          <DialogDescription>
            {tr("Host chạy tiếp từ giai đoạn {stage}. Các giai đoạn đã xong giữ kết quả, và vẫn là đầu vào của giai đoạn sau.", { stage: stage.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2.5 text-sm">
          <p data-testid="resume-what">
            {run.failedChecks?.length
              ? tr(
                  "Các bước đã xong không chạy lại. Host chạy lại những kiểm tra của giai đoạn chưa được tính là đạt; nếu giai đoạn có vòng sửa, người sửa có thể đổi tệp trong thư mục.",
                )
              : stage.manual
                ? tr("Giai đoạn này là bước tay: nó chờ bạn đánh dấu xong một lần nữa.")
                : steps.length > 0
                  ? tr("Chạy lại, mỗi bước trong một phiên Claude mới với cùng prompt: {roles}.", { roles: steps.map((p) => roleName(p.role)).join(", ") })
                  : tr("Các bước của giai đoạn này đã xong: host làm tiếp phần còn dở, vòng sửa hoặc cổng duyệt.")}
          </p>
          <HowRan s={run.settings} />
          <Alert variant="warning">
            <AlertDescription className="text-xs">
              {run.failedChecks?.length
                ? tr("Nếu một lần chạy khác đang dùng cùng thư mục, hai lần chạy có thể ghi đè lên nhau.")
                : tr(
                    "Bước hỏng có thể đã sửa file trong thư mục. Các thay đổi đó vẫn còn, và bước chạy lại làm việc trên chúng. Nếu một lần chạy khác đang dùng cùng thư mục, hai lần chạy có thể ghi đè lên nhau.",
                  )}
            </AlertDescription>
          </Alert>
          <p className="text-xs text-muted-foreground">{tr("Cổng duyệt mà host đóng khi lần chạy dừng sẽ hỏi lại bạn. Cổng bạn đã duyệt giữ nguyên.")}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onResume().finally(() => setBusy(false));
            }}
          >
            {tr("Chạy tiếp")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One line saying how a run was started: the level of its permissions, its limits, model and effort. What can be read (the commands, a custom set) opens under it. */
function HowRan({ s }: { s?: StartedWith }) {
  if (!s)
    return (
      <Card size="sm" className="mt-2 py-1.5 text-xs text-muted-foreground">
        {tr("Chưa ghi lại cách chạy: lần chạy này bắt đầu trước khi ikeTerm lưu nó.")}
      </Card>
    );
  const level = levelOf(s.permissions);
  const p = s.permissions ?? {};
  const name = level === "custom" ? tr("Tùy chỉnh") : level === "default" ? tr("Mặc định của Claude") : tr(LEVELS.find((l) => l[0] === level)![1]);
  const list = level === "run" ? (p.allow ?? []) : null;
  const line = [
    ...(list ? [tr("{n} lệnh", { n: list.length })] : []),
    ...(s.limits?.maxTurns ? [tr("{n} lượt", { n: s.limits.maxTurns })] : []),
    ...(s.limits?.maxSeconds ? [tr("{n} giây", { n: s.limits.maxSeconds })] : []),
    s.model || tr("model mặc định"),
    s.effort ? tr("effort {n}", { n: s.effort }) : tr("effort theo role"),
  ].join(" · ");
  const head = (
    <>
      <span className="font-semibold text-foreground">{name}</span> <span className="text-muted-foreground">· {line}</span>
    </>
  );
  if (level === "custom" || list)
    return (
      <Collapsible asChild>
        <Card size="sm" className="group mt-2 py-1.5 text-xs" data-testid="run-how">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
            <span>{head}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CodeBlock className="mt-2">
              {list
                ? list.join("\n")
                : `mode: ${p.mode ?? "default"}\nallow: ${(p.allow ?? []).join(", ") || tr("(không có)")}\ndeny: ${(p.deny ?? []).join(", ") || tr("(không có)")}`}
            </CodeBlock>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    );
  return (
    <Card size="sm" className="mt-2 py-1.5 text-xs" data-testid="run-how">
      {head}
    </Card>
  );
}

/** The choice in one line, under the dialog. */
const summary = (s: RunSettings) =>
  [
    tr(LEVELS.find((l) => l[0] === s.level)![1]),
    ...(s.level === "run" ? [tr("{n} lệnh", { n: commandLines(s.commands).length })] : []),
    tr("{n} lượt", { n: s.turns.trim() || DEFAULT_TURNS }),
    tr("{n} giây", { n: s.seconds.trim() || DEFAULT_SECONDS }),
    s.model || tr("model mặc định"),
    s.effort ? tr("effort {n}", { n: s.effort }) : tr("effort theo role"),
  ].join(" · ");

/** What a person does when they have done a manual stage by hand: an optional note for the next stage (a link, a result), then done or not done. */
function ManualFooter({ onDone }: { onDone: (ok: boolean, note: string) => void }) {
  const [note, setNote] = useState("");
  const bytes = new TextEncoder().encode(note.trim()).length;
  return (
    <div className="grid gap-2 rounded-b-lg border-t border-state-waiting/35 bg-state-waiting/8 px-2.5 py-2 text-xs">
      <span>{tr("Giai đoạn này do bạn làm tay. Làm xong rồi thì báo ở đây.")}</span>
      <Textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label={tr("Ghi chú cho giai đoạn sau")}
        placeholder={tr("Ghi chú (tùy chọn): giai đoạn sau đọc nó như dữ liệu, ví dụ đường dẫn video hoặc kết quả. Nếu không xong, ghi một dòng lý do.")}
      />
      <span className="flex gap-1.5">
        <Button size="xs" variant="outline" disabled={note.includes("\n") || bytes > 300} onClick={() => onDone(false, note.trim())}>
          {tr("Không xong")}
        </Button>
        <Button size="xs" className="ml-auto" disabled={bytes > 4096} onClick={() => onDone(true, note.trim())}>
          {tr("Đã xong")}
        </Button>
      </span>
    </div>
  );
}

/** What a request from the API asked to run (Phase 7): shown as it is, and run as it is, whatever the dialog would pick. */
export type FixedRun = { workflow: string; task: string; ticket: string; cwd: string; from: string };

export function StartDialog({
  fixed,
  seen,
  again,
  fw,
  repos,
  hosts,
  workflowsOf,
  needsFramework,
  onImport,
  error,
  onClose,
  onStart,
}: {
  fixed?: FixedRun;
  /** What `fixed` came in, as last read: a failed read of its workflow's retries is asked again when this changes. */
  seen?: unknown;
  /** A run started again from the start: every field is filled from it, and stays the user's to change. */
  again?: AgainRun;
  fw: Framework;
  repos: string[];
  hosts: { id: string; name: string; state: ConnState }[];
  workflowsOf: (hostId: string) => WorkflowSummary[];
  needsFramework: string[];
  onImport: (hostId: string) => Promise<void>;
  error: string | null;
  onClose: () => void;
  onStart: (hostId: string, workflow: string, task: string, cwd: string, o: RunStartOptions) => Promise<void>;
}) {
  // a request of the queue is approved on the host that keeps it, the one host it gives
  const [hostId, setHostId] = useState(again?.hostId ?? (fixed && hosts.length === 1 ? hosts[0].id : LOCAL_HOST));
  const host = hosts.find((h) => h.id === hostId) ?? hosts[0];
  const remote = hostId !== LOCAL_HOST;
  const listed = workflowsOf(hostId);
  const workflows = readable(listed);
  // the one asked for, by a request or a run started again, when the host lists it but it cannot be read
  const cannot = listed.find((x) => x.id === (fixed?.workflow ?? again?.workflow) && unreadable(x));
  const [picked, setWorkflow] = useState(again?.workflow ?? "");
  // a host has its own workflows: the one picked for another host does not carry over. A run started again whose workflow is gone picks
  // none, so another is never run with its task unseen
  const gone = !!again && !workflows.some((x) => x.id === again.workflow);
  const workflow = fixed ? fixed.workflow : workflows.some((x) => x.id === picked) ? picked : gone && picked === again.workflow ? "" : (workflows[0]?.id ?? "");
  const [task, setTask] = useState(fixed?.task ?? again?.task ?? "");
  const againLocal = again?.hostId === LOCAL_HOST ? again.cwd : undefined;
  const [localCwd, setLocalCwd] = useState(fixed?.cwd ?? againLocal ?? repos[0] ?? "");
  // a folder is typed per host: the one typed for another host is not carried over
  const [remoteCwds, setRemoteCwds] = useState<Record<string, string>>(again && !againLocal ? { [again.hostId]: again.cwd } : {});
  const remoteCwd = remoteCwds[hostId] ?? "";
  const setRemoteCwd = (v: string) => setRemoteCwds((m) => ({ ...m, [hostId]: v }));
  // on another machine the folder is typed: this machine's repos mean nothing there
  // a request's folder is its own, on whichever host
  // "Host rảnh nhất" (IKE-243): one folder, the same path on every host, and the host the pick found shown with its warnings
  const [auto, setAuto] = useState(false);
  const [autoCwd, setAutoCwd] = useState("");
  // "the least busy host changed" holds only for the folder and workflow it was said for
  const [moved, setMoved] = useState<{ text: string; for: string } | null>(null);
  const cwd = fixed ? fixed.cwd : auto ? autoCwd.trim() : remote ? remoteCwd.trim() : localCwd;
  const least = useLeastBusy(auto, cwd, (id) => readable(workflowsOf(id)).some((x) => x.id === workflow), workflow);
  useEffect(() => {
    if (auto && least.picked?.id) setHostId(least.picked.id);
  }, [auto, least.picked]);
  const offerImport = needsFramework.includes(hostId);
  const connected = host.state.state === "connected";
  const [busy, setBusy] = useState(false);
  // the last choice is the default, so a run is never started on a level the user did not see
  // a run started again shows how it ran
  const [set, setSet] = useState<RunSettings>(() => (again?.settings ? settingsOf(again.settings) : parseRunSettings(localStorage.getItem(RUN_SETTINGS_KEY))));
  const change = (p: Partial<RunSettings>) => setSet((x) => ({ ...x, ...p }));
  // a workflow of an extension runs within what was approved for it: the levels above it are off, and its commands are the ones it asked
  // for. The user's own settings stay as they are, and are not kept from such a run.
  const extension = workflows.find((x) => x.id === workflow)?.extension;
  const [limit, setLimit] = useState<(ExtPermissions & { id: string }) | null>(null);
  const [extCommands, setExtCommands] = useState("");
  useEffect(() => {
    setLimit(null);
    if (!extension) return;
    let live = true;
    invoke<Extension[]>("extension_list", hostId === LOCAL_HOST ? {} : { hostId }).then(
      (list) => {
        const e = list.find((x) => x.id === extension);
        if (!live || !e) return;
        setLimit({ ...e.permissions, id: e.id });
        setExtCommands((e.permissions.commands ?? []).join("\n"));
      },
      () => {},
    );
    return () => void (live = false);
  }, [extension, hostId]);
  const rank = { read: 0, edit: 1, run: 2 };
  const shown: RunSettings = limit ? { ...set, level: rank[set.level] > rank[limit.level] ? limit.level : set.level, commands: extCommands } : set;
  const changeShown = (p: Partial<RunSettings>) => {
    if (!limit || p.commands === undefined) return change(p);
    setExtCommands(p.commands);
    const { commands: _, ...rest } = p;
    change(rest);
  };
  const errors = settingsErrors(shown);
  const def = fw.workflows.find((x) => x.id === workflow);
  const agents = def && cwd && !remote ? agentsFor(fw, cwd, def) : {};
  const roles = def ? [...new Set(def.stages.flatMap((s) => [...s.steps.map((p) => p.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]))] : [];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{fixed ? tr("Duyệt yêu cầu chạy quy trình") : again ? tr("Chạy lại từ đầu") : tr("Chạy quy trình")}</DialogTitle>
          <DialogDescription>
            {fixed
              ? tr("{name} xin chạy quy trình này. Quy trình, việc và thư mục là của yêu cầu; bạn chọn cách các bước chạy.", { name: fixed.from })
              : again
                ? tr("Một lần chạy mới, điền sẵn quy trình, việc, thư mục và cách chạy của lần chạy cũ. Bạn sửa được trước khi chạy.")
                : tr("Host chạy các bước. Bạn có thể đóng ứng dụng, lần chạy vẫn tiếp tục.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3.5 text-sm">
          {hosts.length > 1 && !fixed && (
            <div className="grid gap-1.5">
              <span className="font-semibold">{tr("Chạy ở")}</span>
              <PickSelect
                value={auto ? LEAST_BUSY : hostId}
                onChange={(v) => {
                  setMoved(null);
                  if (v !== LEAST_BUSY) return (setAuto(false), setHostId(v));
                  // the workflow stays as picked while the host changes under it
                  setWorkflow(workflow);
                  setAutoCwd(cwd || localCwd);
                  setAuto(true);
                }}
                label={tr("Chạy ở")}
                options={[
                  [LEAST_BUSY, tr("Host rảnh nhất")],
                  ...hosts.map(
                    (h) =>
                      [h.id, `${h.id === LOCAL_HOST ? tr("Máy này") : h.name}${h.state.state === "connected" ? "" : ` · ${tr("chưa nối được")}`}`] as const,
                  ),
                ]}
              />
              {auto && (
                <span className="text-xs text-muted-foreground" data-testid="least-busy">
                  {moved?.for === `${cwd}|${workflow}` ? moved.text : pickedText(least.picked, cwd)}
                </span>
              )}
              {!connected && <span className="text-xs text-muted-foreground">{tr("Host này chưa nối được. Xem trạng thái ở thanh trên.")}</span>}
            </div>
          )}
          {error && <Alert variant="destructive">{error}</Alert>}
          <SandboxWarning hostId={hostId} />
          {offerImport && (
            <Alert variant="warning" data-testid="host-needs-framework">
              <AlertTitle>{tr("Host này chưa có quy trình")}</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-2 text-xs">
                <span>{tr("Nhập role và quy trình của ikeTerm vào host này một lần. Việc này ghi vào dữ liệu của host trên máy kia.")}</span>
                <Button size="sm" variant="outline" className="shrink-0" disabled={busy} onClick={() => void onImport(hostId)}>
                  {tr("Nhập Framework vào host này")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Quy trình")}</span>
            {fixed ? (
              <span data-testid="fixed-workflow">{listed.find((x) => x.id === workflow)?.name ?? workflow}</span>
            ) : (
              <PickSelect
                value={workflow}
                onChange={setWorkflow}
                label={tr("Quy trình")}
                options={workflows.map((x) => [x.id, tr("{name} · {stages} giai đoạn, {steps} bước", { name: x.name, stages: x.stages, steps: x.steps })])}
              />
            )}
            {gone && !workflow && (
              <span className="text-xs text-state-waiting">
                {cannot
                  ? tr("Phiên bản này chưa đọc được quy trình này: chọn một quy trình khác.")
                  : tr("Quy trình của lần chạy cũ không còn trên host này: chọn một quy trình khác.")}
              </span>
            )}
            {fixed && <RetryCostLine hostId={hostId} workflow={fixed.workflow} seen={seen} className="text-xs text-state-waiting" />}
            {fixed && cannot && <span className="text-xs text-state-waiting">{tr("Phiên bản này chưa đọc được quy trình này nên không chạy được.")}</span>}
          </div>
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Việc cần làm")}</span>
            <Textarea rows={3} value={task} readOnly={!!fixed} onChange={(e) => setTask(e.target.value)} aria-label={tr("Việc cần làm")} />
            {(fixed?.ticket || again?.ticket) && (
              <span className="text-xs text-muted-foreground">{tr("Ticket: {key}", { key: fixed?.ticket || again?.ticket || "" })}</span>
            )}
          </div>
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Thư mục")}</span>
            {fixed ? (
              <span className="font-mono text-xs" data-testid="fixed-cwd">
                {fixed.cwd}
                {!repos.includes(fixed.cwd) && <span className="ml-2 font-sans text-state-waiting">{tr("không phải repo bạn đã mở")}</span>}
              </span>
            ) : auto ? (
              <>
                <Input value={autoCwd} onChange={(e) => setAutoCwd(e.target.value)} aria-label={tr("Thư mục")} />
                <span className="text-xs text-muted-foreground">{tr("Cùng đường dẫn trên mọi host. Host không có thư mục này bị bỏ qua.")}</span>
              </>
            ) : remote ? (
              <>
                <Input value={remoteCwd} onChange={(e) => setRemoteCwd(e.target.value)} placeholder="/home/me/project" aria-label={tr("Thư mục")} />
                <span className="text-xs text-muted-foreground">
                  {tr("Đường dẫn trên máy đó. Host kiểm tra thư mục có tồn tại. Vai làm việc theo lời dặn của vai, không gán agent của repo.")}
                </span>
              </>
            ) : (
              <PickSelect
                value={localCwd}
                onChange={setLocalCwd}
                label={tr("Thư mục")}
                options={(againLocal && !repos.includes(againLocal) ? [...repos, againLocal] : repos).map((r) => [r, `${basename(r)} · ${r}`])}
              />
            )}
          </div>
          {roles.length > 0 && !remote && (
            <div className="grid gap-1.5">
              <span className="font-semibold">
                {tr("Mỗi vai làm việc như agent nào")} <span className="font-normal text-muted-foreground">· {tr("theo gán của repo")}</span>
              </span>
              <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-lg border bg-background px-2.5 py-2 text-xs">
                {roles.map((id) => (
                  <span key={id} className="contents">
                    <span>{fw.roles.find((r) => r.id === id)?.name ?? id}</span>
                    {agents[id] ? (
                      <span className="font-mono">{agents[id]}</span>
                    ) : (
                      <span className="text-muted-foreground">{tr("không gán · dùng lời dặn của vai")}</span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
          <RunSettingsFields set={shown} change={changeShown} errors={errors} limit={limit} />
        </div>
        <DialogFooter>
          <span className="mr-auto self-center text-xs text-muted-foreground">{summary(shown)}</span>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={
              busy ||
              !workflow ||
              !cwd ||
              !task.trim() ||
              Object.keys(errors).length > 0 ||
              !connected ||
              offerImport ||
              (auto && !least.picked?.id) ||
              (!!fixed && !!cannot)
            }
            onClick={() => {
              setBusy(true);
              if (!limit) localStorage.setItem(RUN_SETTINGS_KEY, JSON.stringify(set));
              void (async () => {
                // the loads may have changed since the pick: another host is shown first, with its warnings, and waits for a second click
                if (auto) {
                  const p = await least.again();
                  if (p.id !== hostId) {
                    if (p.id) setHostId(p.id);
                    setMoved(
                      p.id ? { text: tr("Host rảnh nhất giờ là {host}. Xem lại rồi bấm Chạy lần nữa.", { host: p.name }), for: `${cwd}|${workflow}` } : null,
                    );
                    return;
                  }
                }
                await onStart(hostId, workflow, task.trim(), cwd, settingsArgs(shown));
              })().finally(() => setBusy(false));
            }}
          >
            {fixed ? tr("Duyệt và chạy") : tr("Chạy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
