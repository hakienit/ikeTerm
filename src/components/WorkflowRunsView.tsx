import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { useWorkflowRuns } from "@/lib/useWorkflowRuns";
import {
  DEFAULT_SECONDS,
  DEFAULT_TURNS,
  agentsFor,
  commandLines,
  currentStage,
  parseRunSettings,
  howShort,
  levelOf,
  progress,
  runKey,
  settingsArgs,
  settingsErrors,
  waitingFor,
  LOCAL_HOST,
  type ConnState,
  type HostRun,
  type PermLevel,
  type RunSettings,
  type RunStage,
  type RunStartOptions,
  type StartedWith,
  type RunState,
  type WorkflowRun,
  type WorkflowSummary,
} from "@/lib/workflows";
import { basename } from "@/lib/worktrees";
import { cn } from "@/lib/utils";

type Tone = "waiting" | "busy" | "error" | "outline";

const STATE_LABEL = {
  pending: "Chưa tới",
  running: "Đang chạy",
  succeeded: "Xong",
  failed: "Hỏng",
  skipped: "Bỏ qua",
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

const when = (iso: string) => new Date(iso).toLocaleString();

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
            s.state === "succeeded"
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

export function WorkflowRunsView({ fw, ready, repos, epoch }: { fw: Framework; ready: boolean; repos: string[]; epoch: number }) {
  const w = useWorkflowRuns(fw, ready, epoch);
  const [starting, setStarting] = useState(false);
  const [deleting, setDeleting] = useState<HostRun | null>(null);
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
        .filter((g) => g.kind === "stage" && g.run && going.has(runKey(h.id, g.run)))
        .map((g) => runKey(h.id, g.run!)),
    ),
  );
  const several = w.hosts.length > 1;
  const hostName = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (w.hosts.find((h) => h.id === id)?.name ?? id));
  const roleName = (id: string) => fw.roles.find((r) => r.id === id)?.name ?? id;
  const run = w.detail;
  const waits = run ? waitingFor(run, w.gatesOf(run.hostId)) : [];

  const stage = (s: RunStage, n: number) => {
    const gate = waits.find((x) => x.kind === "gate" && x.stage === s.id);
    const manual = waits.some((x) => x.kind === "stage_done" && x.stage === s.id);
    return (
      <div key={s.id} data-testid={`run-stage-${s.id}`} className={cn("mt-2.5 rounded-lg border bg-card", (gate || manual) && "border-state-waiting/55")}>
        <div className="flex items-center gap-2 px-2.5 py-2 text-sm">
          <span className="grid size-[18px] place-items-center rounded-full border text-(length:--text-2xs) text-muted-foreground">{n}</span>
          <span className="font-semibold">{s.name}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {s.manual && <Badge variant="outline">{tr("Bước tay")}</Badge>}
            {s.round > 0 && <Badge variant="outline">{tr("Vòng sửa {count}", { count: s.round })}</Badge>}
            <Badge variant={gate || manual ? "waiting" : STATE_TONE[s.state]}>{gate || manual ? tr("Chờ bạn") : tr(STATE_LABEL[s.state])}</Badge>
          </span>
        </div>
        {(s.steps.length > 0 || s.note) && (
          <div className="border-t px-2.5 py-1.5">
            {s.steps.map((p) => (
              <div key={p.id} className="flex items-baseline gap-2 py-1 text-xs">
                <span className={cn("size-2 shrink-0 translate-y-px rounded-full", DOT[STATE_TONE[p.state]])} />
                <span className="min-w-28 font-medium">{roleName(p.role)}</span>
                <span className="flex-1 text-muted-foreground">{p.note ?? tr(STATE_LABEL[p.state])}</span>
              </div>
            ))}
            {s.note && <p className="py-1 text-xs text-muted-foreground">{s.note}</p>}
          </div>
        )}
        {gate?.kind === "gate" && (
          <div className="flex items-center gap-2 rounded-b-lg border-t border-state-waiting/35 bg-state-waiting/8 px-2.5 py-2 text-xs">
            <span>
              {tr("Giai đoạn này cần bạn duyệt trước khi đi tiếp:")} {gate.label && <b>{gate.label}</b>}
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
        )}
        {manual && run && <ManualFooter onDone={(ok, note) => void w.stageDone(run, s.id, ok, note)} />}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3" data-testid="workflow-runs">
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
          disabled={w.hosts.every((h) => w.workflowsOf(h.id).length === 0 && !w.needsFramework.includes(h.id))}
          onClick={() => setStarting(true)}
        >
          <Plus />
          {tr("Chạy quy trình")}
        </Button>
      </div>
      {w.error && <Alert variant="destructive">{w.error}</Alert>}
      {w.runs.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Chưa có lần chạy nào")}</EmptyTitle>
            <EmptyDescription>{tr("Chạy một quy trình để thấy các giai đoạn và bước ở đây.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid grid-cols-[minmax(230px,330px)_1fr] items-start gap-4">
          <div className="grid gap-1.5">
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
                    <span className={cn("size-2 shrink-0 rounded-full", DOT[waiting ? "waiting" : RUN_TONE[r.state]])} />
                    <span className="truncate font-semibold">{r.name}</span>
                    <Badge variant={waiting ? "waiting" : RUN_TONE[r.state]} className="ml-auto shrink-0">
                      {waiting ? tr("Chờ bạn") : tr(RUN_LABEL[r.state])}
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
                <div className="flex items-start gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold">{run.name}</h2>
                    <p className="text-xs text-muted-foreground">
                      {several && `${hostName(run.hostId)} · `}
                      {run.ticket && `${run.ticket} · `}
                      {when(run.createdAt)}
                    </p>
                  </div>
                  {run.state === "running" && (
                    <Button size="sm" variant="outline" className="ml-auto text-state-error" onClick={() => void w.cancel(run)}>
                      {tr("Hủy lần chạy")}
                    </Button>
                  )}
                  {run.state !== "running" && (
                    <Button size="sm" variant="outline" className="ml-auto text-state-error" onClick={() => setDeleting(run)}>
                      {tr("Xóa lần chạy")}
                    </Button>
                  )}
                </div>
                <HowRan s={run.settings} />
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
                {run.stages.map((s, i) => stage(s, i + 1))}
              </>
            )}
          </div>
        </div>
      )}
      {deleting && (
        <Dialog open onOpenChange={(o) => !o && setDeleting(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{tr("Xóa lần chạy?")}</DialogTitle>
              <DialogDescription>{tr("Lần chạy này, các Task và kết quả của các bước sẽ bị xóa khỏi host. Không hoàn tác được.")}</DialogDescription>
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

const SETTINGS_KEY = "iketerm.runSettings";
const MODELS = ["opus", "sonnet", "haiku", "fable"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const LEVELS: [PermLevel, string, string][] = [
  ["read", "Chỉ đọc", "Đọc và tìm trong tệp. Không sửa tệp, không chạy lệnh."],
  ["edit", "Cho sửa tệp", "Thêm: sửa và tạo tệp trong thư mục. Vẫn không chạy lệnh."],
  ["run", "Cho chạy lệnh", "Thêm: sửa tệp và chạy đúng những lệnh bạn liệt kê."],
];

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

function StartDialog({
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
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const host = hosts.find((h) => h.id === hostId) ?? hosts[0];
  const remote = hostId !== LOCAL_HOST;
  const workflows = workflowsOf(hostId);
  const [picked, setWorkflow] = useState("");
  // a host has its own workflows: the one picked for another host does not carry over
  const workflow = workflows.some((x) => x.id === picked) ? picked : (workflows[0]?.id ?? "");
  const [task, setTask] = useState("");
  const [localCwd, setLocalCwd] = useState(repos[0] ?? "");
  // a folder is typed per host: the one typed for another host is not carried over
  const [remoteCwds, setRemoteCwds] = useState<Record<string, string>>({});
  const remoteCwd = remoteCwds[hostId] ?? "";
  const setRemoteCwd = (v: string) => setRemoteCwds((m) => ({ ...m, [hostId]: v }));
  // on another machine the folder is typed: this machine's repos mean nothing there
  const cwd = remote ? remoteCwd.trim() : localCwd;
  const offerImport = needsFramework.includes(hostId);
  const connected = host.state.state === "connected";
  const [busy, setBusy] = useState(false);
  // the last choice is the default, so a run is never started on a level the user did not see
  const [set, setSet] = useState<RunSettings>(() => parseRunSettings(localStorage.getItem(SETTINGS_KEY)));
  const change = (p: Partial<RunSettings>) => setSet((x) => ({ ...x, ...p }));
  const errors = settingsErrors(set);
  const def = fw.workflows.find((x) => x.id === workflow);
  const agents = def && cwd && !remote ? agentsFor(fw, cwd, def) : {};
  const roles = def ? [...new Set(def.stages.flatMap((s) => [...s.steps.map((p) => p.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]))] : [];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{tr("Chạy quy trình")}</DialogTitle>
          <DialogDescription>{tr("Host chạy các bước. Bạn có thể đóng ứng dụng, lần chạy vẫn tiếp tục.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3.5 text-sm">
          {hosts.length > 1 && (
            <div className="grid gap-1.5">
              <span className="font-semibold">{tr("Chạy ở")}</span>
              <PickSelect
                value={hostId}
                onChange={setHostId}
                label={tr("Chạy ở")}
                options={hosts.map((h) => [
                  h.id,
                  `${h.id === LOCAL_HOST ? tr("Máy này") : h.name}${h.state.state === "connected" ? "" : ` · ${tr("chưa nối được")}`}`,
                ])}
              />
              {!connected && <span className="text-xs text-muted-foreground">{tr("Host này chưa nối được. Xem trạng thái ở thanh trên.")}</span>}
            </div>
          )}
          {error && <Alert variant="destructive">{error}</Alert>}
          {offerImport && (
            <Alert variant="warning" data-testid="host-needs-framework">
              <AlertTitle>{tr("Host này chưa có quy trình")}</AlertTitle>
              <AlertDescription className="flex items-center gap-3 text-xs">
                <span>{tr("Nhập role và quy trình của ikeTerm vào host này một lần. Việc này ghi vào dữ liệu của host trên máy kia.")}</span>
                <Button size="sm" variant="outline" className="ml-auto shrink-0" disabled={busy} onClick={() => void onImport(hostId)}>
                  {tr("Nhập Framework vào host này")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Quy trình")}</span>
            <PickSelect
              value={workflow}
              onChange={setWorkflow}
              label={tr("Quy trình")}
              options={workflows.map((x) => [x.id, tr("{name} · {stages} giai đoạn, {steps} bước", { name: x.name, stages: x.stages, steps: x.steps })])}
            />
          </div>
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Việc cần làm")}</span>
            <Textarea rows={3} value={task} onChange={(e) => setTask(e.target.value)} aria-label={tr("Việc cần làm")} />
          </div>
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Thư mục")}</span>
            {remote ? (
              <>
                <Input value={remoteCwd} onChange={(e) => setRemoteCwd(e.target.value)} placeholder="/home/me/project" aria-label={tr("Thư mục")} />
                <span className="text-xs text-muted-foreground">
                  {tr("Đường dẫn trên máy đó. Host kiểm tra thư mục có tồn tại. Vai làm việc theo lời dặn của vai, không gán agent của repo.")}
                </span>
              </>
            ) : (
              <PickSelect value={localCwd} onChange={setLocalCwd} label={tr("Thư mục")} options={repos.map((r) => [r, `${basename(r)} · ${r}`])} />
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
          <div className="grid gap-1.5">
            <span className="font-semibold">{tr("Các bước được làm gì trong thư mục")}</span>
            <RadioGroup
              value={set.level}
              onValueChange={(level) => change({ level: level as PermLevel })}
              aria-label={tr("Các bước được làm gì trong thư mục")}
              className="gap-1.5"
            >
              {LEVELS.map(([id, name, hint]) => (
                <RadioCard key={id}>
                  <RadioGroupItem value={id} className="mt-1" />
                  <span>
                    <span className="font-semibold">{tr(name)}</span>
                    <br />
                    <span className="text-xs text-muted-foreground">{tr(hint)}</span>
                  </span>
                </RadioCard>
              ))}
            </RadioGroup>
            {set.level === "read" && (
              <span className="text-xs text-muted-foreground">{tr("Chỉ đọc nên vòng sửa không sửa được gì: chọn Cho sửa tệp nếu quy trình có vòng sửa.")}</span>
            )}
            {set.level === "run" && (
              <div className="grid gap-1">
                <span className="text-xs font-semibold">
                  {tr("Lệnh được chạy")} <span className="font-normal text-muted-foreground">· {tr("mỗi lệnh một dòng, dạng mẫu của Claude")}</span>
                </span>
                <Textarea
                  rows={4}
                  className="font-mono text-xs"
                  value={set.commands}
                  aria-label={tr("Lệnh được chạy")}
                  aria-invalid={errors.commandLine !== undefined}
                  placeholder={"Bash(git status)\nBash(npm test)"}
                  onChange={(e) => change({ commands: e.target.value })}
                />
                {errors.commandLine !== undefined ? (
                  <span className="text-xs text-destructive">
                    {tr("Dòng {n} không phải mẫu lệnh dạng Bash(...), hoặc cho chạy mọi lệnh.", { n: errors.commandLine })}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {tr(
                      "Lệnh không có trong danh sách bị từ chối. Bash(git diff:*) cho mọi lệnh bắt đầu bằng git diff. Để trống thì mức này giống Cho sửa tệp.",
                    )}
                  </span>
                )}
              </div>
            )}
          </div>
          <Collapsible asChild>
            <Card size="sm" className="group py-2">
              <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-1.5 rounded-md text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                {tr("Nâng cao")}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2.5 grid grid-cols-4 gap-2.5">
                  <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                    {tr("Số lượt mỗi bước")}
                    <Input
                      inputMode="numeric"
                      value={set.turns}
                      placeholder={String(DEFAULT_TURNS)}
                      aria-invalid={!!errors.turns}
                      onChange={(e) => change({ turns: e.target.value })}
                    />
                    {errors.turns && <span className="text-destructive">{tr("Từ 1 đến 200.")}</span>}
                  </Label>
                  <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                    {tr("Thời gian mỗi bước (giây)")}
                    <Input
                      inputMode="numeric"
                      value={set.seconds}
                      placeholder={String(DEFAULT_SECONDS)}
                      aria-invalid={!!errors.seconds}
                      onChange={(e) => change({ seconds: e.target.value })}
                    />
                    {errors.seconds && <span className="text-destructive">{tr("Từ 10 đến 7200.")}</span>}
                  </Label>
                  <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                    {tr("Model")}
                    <PickSelect
                      label={tr("Model")}
                      value={set.model}
                      onChange={(model) => change({ model })}
                      options={[["", tr("Mặc định của Claude")], ...MODELS.map((m) => [m, m] as const)]}
                    />
                  </Label>
                  <Label className="grid gap-1 text-xs font-normal leading-normal text-muted-foreground">
                    {tr("Effort")}
                    <PickSelect
                      label={tr("Effort")}
                      value={set.effort}
                      onChange={(effort) => change({ effort })}
                      options={[["", tr("Theo role")], ...EFFORTS.map((m) => [m, m] as const)]}
                    />
                  </Label>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {tr(
                    "Để trống ô nào thì dùng mặc định. Mỗi bước nhận đúng giới hạn này, không phải cả lần chạy. Effort: mức suy nghĩ của Claude cho mỗi bước; Theo role dùng effort ghi ở từng role trong Framework.",
                  )}
                </p>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        </div>
        <DialogFooter>
          <span className="mr-auto self-center text-xs text-muted-foreground">{summary(set)}</span>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={busy || !workflow || !cwd || !task.trim() || Object.keys(errors).length > 0 || !connected || offerImport}
            onClick={() => {
              setBusy(true);
              localStorage.setItem(SETTINGS_KEY, JSON.stringify(set));
              void onStart(hostId, workflow, task.trim(), cwd, settingsArgs(set)).finally(() => setBusy(false));
            }}
          >
            {tr("Chạy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
