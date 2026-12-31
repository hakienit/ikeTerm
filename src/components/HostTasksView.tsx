import { shownNote } from "@/lib/engineNote";
import { failureWords } from "@/lib/transcript";
import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { PassedOverNote } from "@/components/StageChecks";
import { Badge } from "@/components/ui/badge";
import { ChecksPart } from "@/components/ChecksPart";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RunSettingsFields } from "@/components/RunSettingsFields";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { HostChip } from "@/components/WorkflowRunsView";
import { Segmented } from "@/components/ui/segmented";
import { PickSelect } from "@/components/PickSelect";
import { pickedText, useLeastBusy } from "@/lib/leastBusy";
import { SandboxWarning } from "@/components/SandboxGuard";
import { AutomaticStopBanner } from "@/components/AutomaticStopBanner";
import { TaskReviewDialog } from "@/components/TaskReviewDialog";
import { LinkDialog } from "@/components/viec/ViecDialogs";
import { useViecCaps, useViecConsumer } from "@/lib/useViec";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { executionsOf, gateLabel, taskAction } from "@/lib/hostTasks";
import { tr } from "@/lib/i18n";
import type { Plan, PlanState, StageState, TaskObserved } from "@/lib/tasks";
import { useHostTasks } from "@/lib/useHostTasks";
import { deviceOf, NO_PHONES, phoneWords, type Phones } from "@/lib/phoneDecider";
import { usePhones } from "@/lib/usePhones";
import { useHasRecords } from "@/lib/useTranscript";
import { RecordButton, RunRecord, type RecordAt } from "@/components/RunRecord";
import { basename } from "@/lib/worktrees";
import { DEFAULT_RUN_SETTINGS, LOCAL_HOST, parseRunSettings, settingsErrors, stateLook, type RunSettings, type Tone } from "@/lib/workflows";
import { useReveal } from "@/lib/useReveal";
import { cn } from "@/lib/utils";

/** Who decided a Task or a run, and the queue it waited in (IKE-223), in words. Nothing recorded: a Task from before. */
export function decidedText(by?: string | null, origin?: string | null, phones: Phones = NO_PHONES): string {
  if (!by) return tr("Duyệt bởi: không rõ");
  const [kind, ...rest] = by.split(":");
  const id = rest.join(":");
  const who =
    by === "desktop"
      ? tr("bạn, trên Desktop")
      : by === "discord"
        ? tr("bạn, qua Discord")
        : kind === "phone"
          ? phoneWords(tr, id, phones)
          : kind === "rule"
            ? tr("quy tắc của monitor {id}", { id })
            : kind === "extension"
              ? tr("extension {id}", { id })
              : kind === "plan"
                ? tr("Plan {id}", { id })
                : by;
  if (!origin) return tr("Duyệt bởi {who}", { who });
  const [okind, ...orest] = origin.split(":");
  const oid = orest.join(":");
  const from =
    okind === "api"
      ? tr("yêu cầu API của token {name}", { name: oid })
      : okind === "monitor"
        ? tr("đề xuất của monitor {id}", { id: oid })
        : okind === "phone-bot"
          ? tr("đề xuất của bot Discord")
          : okind === "phone-web"
            ? tr("đề xuất từ trang điện thoại")
            : okind === "agent"
              ? tr("đề xuất của agent trong task {id}", { id: oid })
              : origin;
  return tr("Duyệt bởi {who}, từ {from}", { who, from });
}

const LABEL: Record<TaskObserved, string> = { new: "Chưa chạy", running: "Đang chạy", succeeded: "Xong", failed: "Hỏng", cancelled: "Đã hủy" };
const TONE: Record<TaskObserved, "busy" | "error" | "outline"> = { new: "outline", running: "busy", succeeded: "busy", failed: "error", cancelled: "outline" };
const PLAN_LABEL: Record<PlanState, string> = {
  proposed: "Đề xuất",
  approved: "Đã duyệt",
  running: "Đang chạy",
  done: "Xong",
  failed: "Hỏng",
  cancelled: "Đã hủy",
};
const PLAN_TONE: Record<PlanState, Tone> = {
  proposed: "waiting",
  approved: "busy",
  running: "busy",
  done: "busy",
  failed: "error",
  cancelled: "outline",
};
// a step of the host has the states of a workflow stage, `defects_left` included
const STEP_LABEL: Record<StageState, string> = {
  pending: "Chờ",
  running: "Đang chạy",
  succeeded: "Xong",
  failed: "Hỏng",
  skipped: "Đã bỏ qua",
  cancelled: "Đã hủy",
  defects_left: "Còn lỗi chặn",
};
const taskLook = (state: string) => stateLook(state, LABEL, TONE);
const planLook = (state: string) => stateLook(state, PLAN_LABEL, PLAN_TONE);
const when = (iso: string) => new Date(iso).toLocaleString();

/** The Tasks of one host (this machine's or a remote one in Settings), read-only: the Task, and what ran for it (IKE-168). */
export function HostTasksView({
  epoch,
  repos,
  target,
}: {
  epoch: number;
  repos: string[];
  /** What to show when the view comes up (from Home): the host, then a Task of it, a gate or a Plan. */
  target?: { hostId: string; task?: string; gate?: string; plan?: string };
}) {
  const w = useHostTasks(epoch);
  const phones = usePhones(
    w.hostId,
    [w.detail?.task, ...(w.detail?.executions ?? [])].map((x) => deviceOf(x?.decidedBy)),
  );
  // `aim` picks the host and the Task once; `shown` is the gate or Plan card asked for, kept until the user picks something else
  const aim = useRef(target);
  const [shown, setShown] = useState(target);
  const forget = () => ((aim.current = undefined), setShown(undefined));
  const reveal = useReveal();
  useEffect(() => {
    const to = aim.current;
    if (to && to.hostId !== w.hostId && w.hosts.some((h) => h.id === to.hostId)) w.setHostId(to.hostId);
  }, [w.hosts]); // eslint-disable-line react-hooks/exhaustive-deps
  // only after the list answered: the reset of a host or a connection would clear an earlier selection
  useEffect(() => {
    const to = aim.current;
    if (!to || to.hostId !== w.hostId || !w.connected || w.tasks === null) return;
    aim.current = undefined;
    if (to.task) w.select(to.task);
  }, [w.hostId, w.connected, w.tasks]); // eslint-disable-line react-hooks/exhaustive-deps
  const [making, setMaking] = useState(false);
  const [rerunning, setRerunning] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const records = useHasRecords(w.hostId, w.connected, epoch);
  // what it was opened with stays, whatever the list does under it
  const [record, setRecord] = useState<RecordAt | null>(null);
  const openRecord = (task: string, back: HTMLElement, execution?: string) =>
    setRecord({ hostId: w.hostId, hostName: hostName(w.hostId), task, execution, back });
  // the waits whose cancel is out, as `host|request`
  const [cancelling, setCancelling] = useState<ReadonlySet<string>>(new Set());
  const cancelWait = (request: string) => {
    const key = `${w.hostId}|${request}`;
    setCancelling((c) => new Set(c).add(key));
    void w.cancelWait(request).finally(() => setCancelling((c) => new Set([...c].filter((k) => k !== key))));
  };
  // a host with Việc: a root Lượt giao of this machine can be linked to one
  const caps = useViecCaps();
  useViecConsumer();
  const [linking, setLinking] = useState<{ id: string; title: string; back: HTMLElement | null } | null>(null);
  const [linkedTask, setLinkedTask] = useState<string | null>(null);
  const hostName = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (w.hosts.find((h) => h.id === id)?.name ?? id));
  const remote = w.hosts.filter((h) => h.id !== LOCAL_HOST);
  const current = w.hosts.find((h) => h.id === w.hostId);
  const wait = w.detail ? w.waiting(w.detail.task) : undefined;
  const action = w.detail && taskAction(w.detail.task, w.detail.executions);

  return (
    <div className="@container grid gap-3" data-testid="host-tasks">
      <div className="flex flex-wrap items-center gap-2">
        {remote.length > 0 && (
          <PickSelect value={w.hostId} onChange={(id) => (forget(), w.setHostId(id))} label={tr("Host")} options={w.hosts.map((h) => [h.id, hostName(h.id)])} />
        )}
        {remote.map((h) => (
          <HostChip key={h.id} name={h.name} state={h.state} onRetry={() => w.reconnect(h.id)} />
        ))}
        <Button size="sm" className="ml-auto" disabled={!w.connected} onClick={() => setMaking(true)}>
          <Plus />
          {tr("Task mới")}
        </Button>
      </div>
      {w.connected && (
        // the stop cancels the Tasks of the runs it ends: a new cancelled one is the cue to read the switch again
        <AutomaticStopBanner key={w.hostId} hostId={w.hostId} refresh={`${epoch}|${(w.allTasks ?? []).filter((t) => t.observed === "cancelled").length}`} />
      )}
      {w.error && <Alert variant="destructive">{w.error}</Alert>}
      {w.gates.map((g) => (
        <Alert
          key={g.id}
          variant="warning"
          data-testid={`host-gate-${g.id}`}
          ref={shown?.gate === g.id ? reveal : undefined}
          tabIndex={shown?.gate === g.id ? -1 : undefined}
        >
          <AlertDescription className="flex items-center gap-3 text-xs">
            <span>
              {tr(gateLabel(g.kind))}: <b>{w.allTasks?.find((t) => t.id === g.taskId)?.title ?? g.taskId}</b>
              <PassedOverNote stages={g.passedOver} />
            </span>
            <span className="ml-auto flex shrink-0 gap-1.5">
              <Button size="xs" variant="outline" onClick={() => void w.decide(g.id, false)}>
                {tr("Từ chối")}
              </Button>
              <Button size="xs" onClick={() => void w.decide(g.id, true)}>
                {tr("Duyệt")}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      ))}
      {!w.connected ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Chưa nối được host {name}", { name: hostName(w.hostId) })}</EmptyTitle>
            <EmptyDescription>{current?.state.error ?? current?.state.message ?? tr("Đang nối. Task hiện ra khi nối được.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : w.tasks === null ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{tr("Đang đọc…")}</p>
      ) : w.tasks.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Host này chưa có Task nào")}</EmptyTitle>
            <EmptyDescription>{tr("Task do bạn giao cho agent hiện ở đây. Bước của quy trình xem ở màn Quy trình.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        // one column when the pane is narrow: beside a 330px list the detail has no room for its buttons
        <div className="grid grid-cols-1 items-start gap-4 @xl:grid-cols-[minmax(230px,330px)_minmax(0,1fr)]">
          <div className="grid min-w-0 grid-cols-1 gap-1.5">
            {w.tasks.map((t) => {
              const wait = w.waiting(t);
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`task-${t.id}`}
                  onClick={() => (forget(), w.select(t.id))}
                  className={cn("rounded-lg border bg-card p-2.5 text-left", w.selected === t.id && "border-primary")}
                >
                  <span className="flex items-center gap-2 text-sm">
                    <span className="truncate font-semibold">{t.title}</span>
                    <Badge variant={wait ? "outline" : taskLook(t.observed).tone} className="ml-auto shrink-0">
                      {wait ? tr("Chờ chỗ chạy") : tr(taskLook(t.observed).label)}
                    </Badge>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {wait ? tr("từ {time}", { time: when(wait.askedAt) }) : when(t.updatedAt)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="min-w-0">
            {!w.detail ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr("Chọn một Task để xem nó và các lần chạy.")}</p>
            ) : (
              <div className="grid gap-3" data-testid="task-detail">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1 basis-60 break-words">
                    <h3 className="text-base font-semibold">{w.detail.task.title}</h3>
                    <p className="text-xs text-muted-foreground">
                      {hostName(w.hostId)} · {w.detail.task.cwd} · {when(w.detail.task.createdAt)}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="task-decided">
                      {decidedText(w.detail.task.decidedBy, w.detail.task.origin, phones)}
                    </p>
                    {wait && (
                      <p className="text-xs text-muted-foreground" data-testid="task-waiting">
                        {tr("Chờ chỗ chạy từ {time}", { time: when(wait.askedAt) })}
                      </p>
                    )}
                    {linkedTask === w.detail.task.id && <p className="text-xs text-state-busy">{tr("Đã nối Lượt giao vào Việc.")}</p>}
                  </div>
                  <span className="ml-auto flex flex-wrap justify-end gap-1.5">
                    {w.detail.task.observed !== "running" && (
                      <Button size="xs" variant="outline" onClick={() => setReviewing(true)}>
                        {tr("Xem thay đổi")}
                      </Button>
                    )}
                    {caps === "ready" && w.hostId === LOCAL_HOST && !w.detail.task.run && !w.detail.task.plan && (
                      <Button
                        size="xs"
                        variant="outline"
                        // linking makes the host drop the waiting start (`assignee`)
                        disabled={!!wait}
                        onClick={(e) => (setLinkedTask(null), setLinking({ id: w.detail!.task.id, title: w.detail!.task.title, back: e.currentTarget }))}
                      >
                        {tr("Nối vào Việc…")}
                      </Button>
                    )}
                    {wait ? (
                      <Button size="xs" variant="outline" disabled={cancelling.has(`${w.hostId}|${wait.request}`)} onClick={() => cancelWait(wait.request!)}>
                        {tr("Hủy lệnh chờ")}
                      </Button>
                    ) : action === "stop" ? (
                      <Button size="xs" variant="outline" onClick={() => void w.cancel(w.detail!.task.id)}>
                        {tr("Hủy")}
                      </Button>
                    ) : (
                      action === "start" && (
                        <Button size="xs" onClick={() => setRerunning(w.detail!.task.id)}>
                          {w.detail.executions.length ? tr("Chạy lại") : tr("Chạy")}
                        </Button>
                      )
                    )}
                  </span>
                </div>
                <Card size="sm" className="py-1.5 text-xs">
                  <span className="whitespace-pre-wrap">{w.detail.task.prompt}</span>
                </Card>
                <ChecksPart key={`${w.hostId}\n${w.detail.task.cwd}\n${epoch}`} hostId={w.hostId} source={{ folder: w.detail.task.cwd }} />
                <div className="grid gap-2">
                  <span className="text-sm font-semibold">{tr("Các lần chạy")}</span>
                  {w.detail.executions.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa chạy lần nào.")}</p>}
                  {executionsOf(w.detail.executions).map((e) => (
                    <Card key={e.id} size="sm" className="gap-1 py-1.5 text-xs" data-testid={`task-exec-${e.attempt}`}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {tr("Lần {n}", { n: e.attempt })} · {tr(e.state)}
                        </span>
                        {records && e.mode === "headless" && (
                          <RecordButton what={tr("Lần {n}", { n: e.attempt })} id={e.id} onOpen={(el) => openRecord(w.detail!.task.id, el, e.id)} />
                        )}
                      </span>
                      {e.decidedBy && <span className="text-muted-foreground">{decidedText(e.decidedBy, null, phones)}</span>}
                      {e.fenced === false && (
                        <span className="text-state-waiting" data-testid={`task-exec-${e.attempt}-unfenced`}>
                          {tr("Chạy không có hàng rào")}
                        </span>
                      )}
                      {e.envDropped && e.envDropped.length > 0 && (
                        <span
                          className="text-muted-foreground"
                          tabIndex={0}
                          title={e.envDropped.join("\n")}
                          aria-label={`${tr("{n} biến môi trường của host không được truyền cho lần chạy này", { n: e.envDropped.length })}: ${e.envDropped.join(", ")}`}
                          data-testid={`task-exec-${e.attempt}-env-dropped`}
                        >
                          {tr("{n} biến môi trường của host không được truyền cho lần chạy này", {
                            n: e.envDropped.length >= 100 ? "100+" : e.envDropped.length,
                          })}
                        </span>
                      )}
                      {e.failure && <span className="text-state-error">{failureWords(tr, e.failure)}</span>}
                      {e.result && <span className="whitespace-pre-wrap">{e.result}</span>}
                    </Card>
                  ))}
                </div>
                <div className="grid gap-2" data-testid="task-plans">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    {tr("Plan")}
                    {/* a Plan is proposed by a run of the Task: the host refuses one on the root of a workflow run (IKE-378) */}
                    {w.detail.task.observed !== "running" && !w.detail.task.runRoot && (
                      <Button
                        size="xs"
                        variant="outline"
                        className="ml-auto"
                        // the host refuses a Plan for a Task that waits
                        disabled={!!wait}
                        onClick={() =>
                          void w.propose(w.detail!.task.id).then((why) => setAsked(why ?? tr("Đã nhờ agent đề xuất Plan. Plan hiện ra ở đây khi xong.")))
                        }
                      >
                        {tr("Đề xuất Plan")}
                      </Button>
                    )}
                  </span>
                  {asked && <p className="text-xs text-muted-foreground">{asked}</p>}
                  {w.plans.map((p) => (
                    <PlanCard
                      key={p.id}
                      plan={p}
                      reveal={shown?.plan === p.id ? reveal : undefined}
                      onApprove={() => setApproving(p.id)}
                      onReject={() => void w.rejectPlan(p.id)}
                      onCancel={() => void w.cancelPlan(p.id)}
                      onRecord={records ? openRecord : undefined}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {linking && (
        <LinkDialog
          link={{ kind: "task", task: linking }}
          off={caps !== "ready"}
          returnTo={linking.back}
          onClose={() => setLinking(null)}
          onDone={() => (setLinkedTask(linking.id), setLinking(null))}
        />
      )}
      {reviewing && w.detail && <TaskReviewDialog hostId={w.hostId} hostName={hostName(w.hostId)} task={w.detail.task} onClose={() => setReviewing(false)} />}
      {approving && (
        <TaskDialog
          host={hostName(w.hostId)}
          hostId={w.hostId}
          remote={w.hostId !== LOCAL_HOST}
          repos={repos}
          existing={approving}
          approvePlan
          taskCwd={w.detail?.task.cwd ?? ""}
          onClose={() => setApproving(null)}
          onMake={w.create}
          onRerun={w.approvePlan}
        />
      )}
      {(making || rerunning) && (
        <TaskDialog
          host={hostName(w.hostId)}
          hostId={w.hostId}
          remote={w.hostId !== LOCAL_HOST}
          repos={repos}
          existing={making ? null : rerunning}
          canPick={making && w.hosts.length > 1}
          onClose={() => {
            setMaking(false);
            setRerunning(null);
          }}
          onMake={w.create}
          onRerun={w.rerun}
        />
      )}
      {record && <RunRecord {...record} onClose={() => setRecord(null)} />}
    </div>
  );
}

const KEY = "iketerm.taskRunSettings";

/** A new Task (title, words, folder) or a run of one that is there, and the level and limits it runs under. Runs headless at once. */
function TaskDialog({
  host,
  hostId,
  remote,
  repos,
  existing,
  approvePlan = false,
  taskCwd = "",
  canPick = false,
  onClose,
  onMake,
  onRerun,
}: {
  host: string;
  hostId: string;
  remote: boolean;
  repos: string[];
  existing: string | null;
  /** `existing` is a Plan to approve, not a Task to run: the steps run under the level chosen here. */
  approvePlan?: boolean;
  /** The folder of the Task a Plan is for: where its steps run unless another is picked. */
  taskCwd?: string;
  /** A new Task may go to the least busy host (IKE-243) instead of the one in view. */
  canPick?: boolean;
  onClose: () => void;
  onMake: (title: string, prompt: string, cwd: string, set: RunSettings, target?: string) => Promise<string | null>;
  onRerun: (id: string, set: RunSettings, cwd?: string) => Promise<string | null>;
}) {
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [localCwd, setLocalCwd] = useState(approvePlan ? taskCwd : (repos[0] ?? ""));
  const [remoteCwd, setRemoteCwd] = useState(approvePlan ? taskCwd : "");
  const [set, setSet] = useState<RunSettings>(() => ({ ...DEFAULT_RUN_SETTINGS, ...parseRunSettings(localStorage.getItem(KEY)) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = settingsErrors(set);
  const [auto, setAuto] = useState(false);
  const [autoCwd, setAutoCwd] = useState(repos[0] ?? "");
  // "the least busy host changed" holds only for the folder it was said for
  const [moved, setMoved] = useState<{ text: string; for: string } | null>(null);
  const cwd = auto ? autoCwd.trim() : remote ? remoteCwd.trim() : localCwd;
  const least = useLeastBusy(auto, cwd, () => true);
  // the host the Task goes to: its warnings are the ones shown
  const on = auto ? (least.picked?.id ?? hostId) : hostId;
  const onName = auto && least.picked?.id ? least.picked.name : host;
  const ready = existing !== null ? !approvePlan || cwd : title.trim() && prompt.trim() && cwd;
  const folders = approvePlan && taskCwd && !repos.includes(taskCwd) ? [taskCwd, ...repos] : repos;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{approvePlan ? tr("Duyệt Plan") : existing ? tr("Chạy Task") : tr("Task mới")}</DialogTitle>
          <DialogDescription>
            {tr("Host {name} chạy Task, không cần terminal. Bạn có thể đóng ứng dụng, Task vẫn tiếp tục.", { name: onName })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3.5 text-sm">
          {error && <Alert variant="destructive">{error}</Alert>}
          {canPick && (
            <div className="grid gap-1.5">
              <Segmented
                label={tr("Chạy ở")}
                size="sm"
                value={auto ? "least" : "here"}
                onChange={(v) => (setMoved(null), setAuto(v === "least"))}
                options={[
                  ["here", host],
                  ["least", tr("Host rảnh nhất")],
                ]}
              />
              {auto && (
                <span className="text-xs text-muted-foreground" data-testid="least-busy">
                  {moved?.for === cwd ? moved.text : pickedText(least.picked, cwd)}
                </span>
              )}
            </div>
          )}
          <SandboxWarning hostId={on} />
          {approvePlan && (
            <div className="grid gap-1.5">
              <span className="font-semibold">{tr("Thư mục")}</span>
              {remote ? (
                <Input value={remoteCwd} onChange={(e) => setRemoteCwd(e.target.value)} aria-label={tr("Thư mục")} />
              ) : (
                <PickSelect value={localCwd} onChange={setLocalCwd} label={tr("Thư mục")} options={folders.map((r) => [r, `${basename(r)} · ${r}`])} />
              )}
              <span className="text-xs text-muted-foreground">{tr("Các bước chạy trong thư mục này. Mặc định là thư mục của Task.")}</span>
            </div>
          )}
          {existing === null && (
            <>
              <div className="grid gap-1.5">
                <span className="font-semibold">{tr("Tiêu đề")}</span>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label={tr("Tiêu đề")} />
              </div>
              <div className="grid gap-1.5">
                <span className="font-semibold">{tr("Yêu cầu")}</span>
                <Textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label={tr("Yêu cầu")} />
              </div>
              <div className="grid gap-1.5">
                <span className="font-semibold">{tr("Thư mục")}</span>
                {auto ? (
                  <>
                    <Input value={autoCwd} onChange={(e) => setAutoCwd(e.target.value)} aria-label={tr("Thư mục")} />
                    <span className="text-xs text-muted-foreground">{tr("Cùng đường dẫn trên mọi host. Host không có thư mục này bị bỏ qua.")}</span>
                  </>
                ) : remote ? (
                  <>
                    <Input value={remoteCwd} onChange={(e) => setRemoteCwd(e.target.value)} placeholder="/home/me/project" aria-label={tr("Thư mục")} />
                    <span className="text-xs text-muted-foreground">{tr("Đường dẫn trên máy đó. Host kiểm tra thư mục có tồn tại.")}</span>
                  </>
                ) : (
                  <PickSelect value={localCwd} onChange={setLocalCwd} label={tr("Thư mục")} options={repos.map((r) => [r, `${basename(r)} · ${r}`])} />
                )}
              </div>
            </>
          )}
          <RunSettingsFields set={set} change={(p) => setSet((x) => ({ ...x, ...p }))} errors={errors} task />
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={busy || !ready || Object.keys(errors).length > 0 || (auto && !least.picked?.id)}
            onClick={() => {
              setBusy(true);
              setError(null);
              localStorage.setItem(KEY, JSON.stringify(set));
              void (async () => {
                // the loads may have changed since the pick: another host is shown first, with its warnings, and waits for a second click
                if (auto) {
                  const p = await least.again();
                  if (p.id !== on)
                    return setMoved(p.id ? { text: tr("Host rảnh nhất giờ là {host}. Xem lại rồi bấm Chạy lần nữa.", { host: p.name }), for: cwd } : null);
                }
                const why = await (existing
                  ? onRerun(existing, set, approvePlan && cwd !== taskCwd ? cwd : undefined)
                  : onMake(title, prompt, cwd, set, auto ? on : undefined));
                if (why) setError(why);
                else onClose();
              })().finally(() => setBusy(false));
            }}
          >
            {approvePlan ? tr("Duyệt và chạy") : tr("Chạy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A Plan an agent proposed for a Task: its steps, and the user's decision while it is only proposed. */
function PlanCard({
  plan,
  reveal,
  onApprove,
  onReject,
  onCancel,
  onRecord,
}: {
  plan: Plan;
  reveal?: (el: HTMLElement | null) => void;
  onApprove: () => void;
  onReject: () => void;
  onCancel: () => void;
  /** Absent on a host without records. */
  onRecord?: (task: string, back: HTMLElement) => void;
}) {
  return (
    <Card size="sm" className="gap-1.5 py-2 text-xs" data-testid={`plan-${plan.id}`} ref={reveal} tabIndex={reveal ? -1 : undefined}>
      <span className="flex items-center gap-2">
        <Badge variant={planLook(plan.state).tone}>{tr(planLook(plan.state).label)}</Badge>
        <span className="text-muted-foreground">{when(plan.createdAt)}</span>
        <span className="ml-auto flex gap-1.5">
          {plan.state === "proposed" && (
            <>
              <Button size="xs" variant="outline" onClick={onReject}>
                {tr("Từ chối")}
              </Button>
              <Button size="xs" onClick={onApprove}>
                {tr("Duyệt")}
              </Button>
            </>
          )}
          {(plan.state === "approved" || plan.state === "running") && (
            <Button size="xs" variant="outline" onClick={onCancel}>
              {tr("Hủy Plan")}
            </Button>
          )}
        </span>
      </span>
      {(plan.steps ?? []).map((st) => (
        <span key={st.key} className="flex items-baseline gap-2" data-testid={`plan-step-${st.key}`}>
          <span className="min-w-6 font-mono text-muted-foreground">{st.key}</span>
          <span className="flex-1">
            {st.title}
            {st.gate && <span className="text-muted-foreground"> · {tr("cần bạn duyệt")}</span>}
            {st.dependsOn.length > 0 && <span className="text-muted-foreground"> · {tr("sau {steps}", { steps: st.dependsOn.join(", ") })}</span>}
          </span>
          <span className="text-muted-foreground">{shownNote(tr, st.note) ?? tr(stateLook(st.state, STEP_LABEL).label)}</span>
          {onRecord && st.task && <RecordButton what={st.title} id={st.task} onOpen={(el) => onRecord(st.task!, el)} />}
        </span>
      ))}
    </Card>
  );
}
