import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { StartDialog, type FixedRun } from "@/components/WorkflowRunsView";
import type { Framework } from "@/lib/framework";
import { askedBy } from "@/lib/home";
import { tr } from "@/lib/i18n";
import { byAgent, byMonitor, hostArgs, type ApiQueueState, type ApiRequest, type QueuedRequest, type SubtaskCeiling } from "@/lib/useApiRequests";
import { useReveal } from "@/lib/useReveal";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

/** A request decided by someone else meanwhile (another Desktop, a click before): no error, the list is read again. */
const decided = (e: unknown) => String(e).includes("decided already");

/** A proposal of the phone bot, or of one phone of the phone page, is filed under a pseudo token: it is no API token. */
const byPhone = (r: ApiRequest) => r.tokenId === "phone-bot" || r.tokenId.startsWith("phone-web:");
/** The same, with the host when it is not this machine. */
const askedWhere = (r: QueuedRequest) => (r.hostId === LOCAL_HOST ? askedBy(tr, r) : tr("{who} trên {host}", { who: askedBy(tr, r), host: r.hostName }));
const key = (r: QueuedRequest) => `${r.hostId}|${r.id}`;
const badge = (r: ApiRequest) =>
  r.kind === "run" ? tr("Chạy quy trình") : r.kind === "subtask" ? tr("Task con") : r.kind === "note" ? tr("Ghi chú") : tr("Task");

/** Agents › Task: the proposals waiting for the user on every host: what scripts asked through the local API (Phase 7, A2), what a phone
 * or a host's monitor proposed. A Task is made on approval; a run is approved in the Run workflow dialog, where the user picks how its steps
 * run, on the host that keeps the proposal. */
export function ApiQueue({
  api,
  fw,
  repos,
  reveal,
}: {
  api: ApiQueueState;
  fw: Framework;
  repos: string[];
  /** The proposal to scroll to and focus when the queue comes up (from Home). */
  reveal?: { hostId: string; id: string };
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<QueuedRequest | null>(null);
  const [running, setRunning] = useState<{ r: QueuedRequest; fixed: FixedRun; workflows: WorkflowSummary[] } | null>(null);
  const [sub, setSub] = useState<QueuedRequest | null>(null);
  const revealed = useReveal();
  // an error is about the request it was for: a request that comes later starts clean
  const ids = useRef(new Set<string>());
  useEffect(() => {
    if (api.pending.some((r) => !ids.current.has(key(r)))) setError(null);
    ids.current = new Set(api.pending.map(key));
  }, [api.pending]);
  // a failed approval of the last request is still told: the queue stays for its error
  if (api.pending.length === 0 && !error) return null;

  async function act(r: QueuedRequest, f: () => Promise<unknown>) {
    setBusy(key(r));
    setError(null);
    try {
      await f();
    } catch (e) {
      if (!decided(e)) setError(String(e));
    } finally {
      setBusy(null);
      await api.reload(r.hostId);
    }
  }
  async function approve(r: QueuedRequest) {
    if (r.kind === "task") return act(r, () => invoke("api_request_approve", { ...hostArgs(r), id: r.id }));
    // a note is approved from its whole text, in the dialog that shows it
    if (r.kind === "note") return show(r);
    setError(null);
    if (r.kind === "subtask") {
      try {
        setSub({ ...r, ...(await invoke<ApiRequest>("api_request_get", { ...hostArgs(r), id: r.id })) });
      } catch (e) {
        setError(String(e));
      }
      return;
    }
    try {
      const [whole, workflows] = await Promise.all([
        invoke<ApiRequest>("api_request_get", { ...hostArgs(r), id: r.id }),
        invoke<WorkflowSummary[]>("workflow_list", hostArgs(r)),
      ]);
      const b = whole.body;
      setRunning({
        r,
        workflows,
        fixed: {
          workflow: b.workflow ?? "",
          task: b.task ?? "",
          ticket: b.ticket ?? "",
          cwd: b.cwd ?? "",
          from: byPhone(r) || byMonitor(r) ? askedWhere(r) : `${r.tokenName} (API)`,
        },
      });
    } catch (e) {
      setError(String(e));
    }
  }
  async function show(r: QueuedRequest) {
    try {
      setOpen({ ...r, ...(await invoke<ApiRequest>("api_request_get", { ...hostArgs(r), id: r.id })) });
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="grid gap-2" data-testid="api-queue">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{tr("Đề xuất đang chờ duyệt")}</span>
      {error && <Alert variant="destructive">{error}</Alert>}
      {api.pending.map((r) => (
        <Alert
          key={key(r)}
          variant="warning"
          data-testid={`api-request-${r.id}`}
          ref={reveal?.hostId === r.hostId && reveal.id === r.id ? revealed : undefined}
          tabIndex={reveal?.hostId === r.hostId && reveal.id === r.id ? -1 : undefined}
        >
          <AlertTitle className="flex items-center gap-2">
            <Badge variant="outline">{badge(r)}</Badge>
            <span className="truncate">{r.kind === "run" ? r.body.task : r.kind === "note" ? r.body.text : r.body.title}</span>
          </AlertTitle>
          <AlertDescription className="flex items-center gap-3 text-xs">
            <span className="min-w-0 truncate">
              {tr("từ {name}", { name: askedWhere(r) })} · <span className="font-mono">{r.body.repo ?? r.body.cwd}</span>
              {r.hostId === LOCAL_HOST && r.body.cwd && !repos.includes(r.body.cwd) && (
                <span className="ml-1 text-state-waiting">· {tr("không phải repo bạn đã mở")}</span>
              )}
            </span>
            <span className="ml-auto flex shrink-0 gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => void show(r)}>
                {tr("Xem")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy === key(r)}
                onClick={() => void act(r, () => invoke("api_request_reject", { ...hostArgs(r), id: r.id }))}
              >
                {tr("Từ chối")}
              </Button>
              <Button size="xs" disabled={busy === key(r)} onClick={() => void approve(r)}>
                {tr("Duyệt")}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      ))}
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="max-w-xl">
            <DialogHeader>
              <DialogTitle>
                {open.kind === "run" ? tr("Yêu cầu chạy quy trình") : open.kind === "note" ? tr("Ghi chú cho repo") : (open.body.title ?? tr("Task"))}
              </DialogTitle>
              <DialogDescription>
                {open.kind === "note"
                  ? tr("Một agent viết ghi chú này ({name}). Đọc kỹ trước khi duyệt: mọi lần chạy headless sau này trong repo này đọc ghi chú này.", {
                      name: askedWhere(open),
                    })
                  : byAgent(open)
                    ? tr("Một agent viết lời này ({name}). Đọc kỹ trước khi duyệt: task con làm theo đúng lời này.", { name: askedWhere(open) })
                    : byPhone(open) || byMonitor(open)
                      ? tr("Từ {name}. Đọc kỹ trước khi duyệt: agent làm theo đúng lời này.", { name: askedWhere(open) })
                      : tr("Từ token {name}. Đọc kỹ trước khi duyệt: agent làm theo đúng lời này.", { name: open.tokenName })}
              </DialogDescription>
            </DialogHeader>
            {open.kind === "subtask" && <SubtaskNotes r={open} />}
            <div className="grid gap-2 text-sm">
              {open.kind === "run" && <span>{tr("Quy trình: {id}", { id: open.body.workflow ?? "" })}</span>}
              <span className="font-mono text-xs">{open.body.repo ?? open.body.cwd}</span>
              <CodeBlock className="max-h-80" data-testid="api-request-text">
                {open.kind === "run" ? open.body.task : open.kind === "note" ? open.body.text : open.body.prompt}
              </CodeBlock>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(null)}>
                {tr("Đóng")}
              </Button>
              {open.kind === "note" && (
                <Button
                  disabled={busy === key(open)}
                  onClick={() => {
                    const r = open;
                    setOpen(null);
                    void act(r, () => invoke("api_request_approve", { ...hostArgs(r), id: r.id }));
                  }}
                >
                  {tr("Duyệt ghi chú")}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {sub && (
        <SubtaskDialog
          r={sub}
          busy={busy === key(sub)}
          error={error}
          onClose={() => setSub(null)}
          onApprove={async (run) => {
            await act(sub, () => invoke("api_request_approve", { ...hostArgs(sub), id: sub.id, run }));
            setSub(null);
          }}
        />
      )}
      {running && (
        <StartDialog
          fixed={running.fixed}
          seen={api.pending}
          fw={fw}
          repos={repos}
          hosts={[{ id: running.r.hostId, name: running.r.hostName, state: { state: "connected" } }]}
          workflowsOf={() => running.workflows}
          needsFramework={[]}
          onImport={async () => {}}
          error={error}
          onClose={() => setRunning(null)}
          onStart={async (_host, workflow, task, cwd, o) => {
            const w = fw.workflows.find((x) => x.id === workflow) ?? { id: workflow, stages: [] };
            const r = running.r;
            await act(r, () =>
              invoke("api_request_approve", { ...hostArgs(r), id: r.id, run: runArgs(w, task, cwd, fw, r.hostId === LOCAL_HOST ? cwd : null, o).start }),
            );
            setRunning(null);
          }}
        />
      )}
    </div>
  );
}

/** Read only: the tools that change things are refused, as a run that proposes a Plan has them. */
const CHANGES = ["Bash", "Edit", "Write", "NotebookEdit"];

/** What a sub-task may do at most, in words. */
function ceilingText(c: SubtaskCeiling | undefined): string {
  const l = c?.limits ?? {};
  const parts = [
    c?.model ? tr("model {m}", { m: c.model }) : tr("model mặc định"),
    tr("chế độ {m}", { m: c?.permissionModes?.[0] ?? "default" }),
    tr("công cụ: {list}", { list: (c?.allow ?? []).join(", ") || "-" }),
  ];
  if (c?.deny?.length) parts.push(tr("cấm: {list}", { list: c.deny.join(", ") }));
  if (l.maxTurns) parts.push(tr("{n} lượt", { n: l.maxTurns }));
  if (l.maxBudgetUsd) parts.push(`$${l.maxBudgetUsd}`);
  if (l.maxSeconds) parts.push(tr("{n} giây", { n: l.maxSeconds }));
  return parts.join(" · ");
}

/** What the user must know of a sub-task before it runs: the most it may do, and a workflow that may still work in its folder. */
function SubtaskNotes({ r }: { r: ApiRequest }) {
  return (
    <div className="grid gap-1.5 text-xs" data-testid="subtask-notes">
      <span>{tr("Tối đa như lần chạy đã đề xuất: {what}", { what: ceilingText(r.body.ceiling) })}</span>
      {r.body.run && <span className="text-state-waiting">{tr("Quy trình {run} có thể vẫn đang làm trong thư mục này.", { run: r.body.run })}</span>}
    </div>
  );
}

type Lower = { permissions?: { allow: string[]; deny: string[] }; limits?: { maxTurns?: number; maxBudgetUsd?: number; maxSeconds?: number } };

/** Approving a sub-task: it is made and run at once, at the ceiling or lower (read only, smaller limits); the host refuses more. */
function SubtaskDialog({
  r,
  busy,
  error,
  onClose,
  onApprove,
}: {
  r: ApiRequest;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onApprove: (run: Lower & { workflow: string; task: string; cwd: string }) => Promise<void>;
}) {
  const top = r.body.ceiling?.limits ?? {};
  const [readOnly, setReadOnly] = useState(false);
  const [turns, setTurns] = useState(top.maxTurns ? String(top.maxTurns) : "");
  const [budget, setBudget] = useState(top.maxBudgetUsd ? String(top.maxBudgetUsd) : "");
  const num = (v: string) => (v.trim() && Number(v) > 0 ? Number(v) : undefined);
  const approve = () =>
    onApprove({
      workflow: "",
      task: "",
      cwd: "",
      permissions: readOnly ? { allow: [], deny: CHANGES } : undefined,
      limits: { maxTurns: num(turns), maxBudgetUsd: num(budget), maxSeconds: top.maxSeconds ?? undefined },
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl" data-testid="subtask-dialog">
        <DialogHeader>
          <DialogTitle>{tr("Tạo và chạy task con: {title}", { title: r.body.title ?? "" })}</DialogTitle>
          <DialogDescription>
            {tr("Một agent viết lời này ({name}). Đọc kỹ trước khi duyệt: task con làm theo đúng lời này.", { name: askedBy(tr, r) })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          <span className="font-mono text-xs">{r.body.cwd}</span>
          <CodeBlock className="max-h-60" data-testid="subtask-text">
            {r.body.prompt}
          </CodeBlock>
          <SubtaskNotes r={r} />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={readOnly} onCheckedChange={(v) => setReadOnly(v === true)} aria-label={tr("Chỉ đọc")} />
            {tr("Chỉ đọc (cấm {list})", { list: CHANGES.join(", ") })}
          </label>
          <div className="flex gap-3">
            <label className="grid gap-1 text-xs">
              {tr("Số lượt tối đa")}
              <Input
                type="number"
                min={1}
                max={top.maxTurns ?? undefined}
                value={turns}
                onChange={(e) => setTurns(e.target.value)}
                aria-label={tr("Số lượt tối đa")}
              />
            </label>
            <label className="grid gap-1 text-xs">
              {tr("Ngân sách tối đa (USD)")}
              <Input
                type="number"
                min={0}
                step="0.01"
                max={top.maxBudgetUsd ?? undefined}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                aria-label={tr("Ngân sách tối đa (USD)")}
              />
            </label>
          </div>
          <span className="text-xs text-muted-foreground">{tr("Chỉ hạ được, không nâng: máy chủ từ chối mức cao hơn lần chạy đã đề xuất.")}</span>
          {error && <Alert variant="destructive">{error}</Alert>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={busy} onClick={() => void approve()}>
            {tr("Tạo và chạy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
