import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StartDialog, type FixedRun } from "@/components/WorkflowRunsView";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { byMonitor, hostArgs, type ApiQueueState, type ApiRequest, type QueuedRequest } from "@/lib/useApiRequests";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

/** A request decided by someone else meanwhile (another Desktop, a click before): no error, the list is read again. */
const decided = (e: unknown) => String(e).includes("decided already");

/** A proposal of the phone bot, or of one phone of the phone page, is filed under a pseudo token: it is no API token. */
const byPhone = (r: ApiRequest) => r.tokenId === "phone-bot" || r.tokenId.startsWith("phone-web:");
/** Who asked, as the queue says it: the bot, a phone by the name it was paired with, a host's monitor, or an API token. */
const askedBy = (r: ApiRequest) =>
  r.tokenId === "phone-bot"
    ? tr("Bot điện thoại")
    : byPhone(r)
      ? tr("điện thoại {name}", { name: r.tokenName })
      : byMonitor(r)
        ? tr("monitor {name}", { name: r.tokenName })
        : r.tokenName;
/** The same, with the host when it is not this machine. */
const askedWhere = (r: QueuedRequest) => (r.hostId === LOCAL_HOST ? askedBy(r) : tr("{who} trên {host}", { who: askedBy(r), host: r.hostName }));
const key = (r: QueuedRequest) => `${r.hostId}|${r.id}`;

/** Agents › Task: the proposals waiting for the user on every host: what scripts asked through the local API (Phase 7, A2), what a phone
 * or a host's monitor proposed. A Task is made on approval; a run is approved in the Run workflow dialog, where the user picks how its steps
 * run, on the host that keeps the proposal. */
export function ApiQueue({ api, fw, repos }: { api: ApiQueueState; fw: Framework; repos: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<QueuedRequest | null>(null);
  const [running, setRunning] = useState<{ r: QueuedRequest; fixed: FixedRun; workflows: WorkflowSummary[] } | null>(null);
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
    setError(null);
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
        <Alert key={key(r)} variant="warning" data-testid={`api-request-${r.id}`}>
          <AlertTitle className="flex items-center gap-2">
            <Badge variant="outline">{r.kind === "run" ? tr("Chạy quy trình") : tr("Task")}</Badge>
            <span className="truncate">{r.kind === "run" ? r.body.task : r.body.title}</span>
          </AlertTitle>
          <AlertDescription className="flex items-center gap-3 text-xs">
            <span className="min-w-0 truncate">
              {tr("từ {name}", { name: askedWhere(r) })} · <span className="font-mono">{r.body.cwd}</span>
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
              <DialogTitle>{open.kind === "run" ? tr("Yêu cầu chạy quy trình") : (open.body.title ?? tr("Task"))}</DialogTitle>
              <DialogDescription>
                {byPhone(open) || byMonitor(open)
                  ? tr("Từ {name}. Đọc kỹ trước khi duyệt: agent làm theo đúng lời này.", { name: askedWhere(open) })
                  : tr("Từ token {name}. Đọc kỹ trước khi duyệt: agent làm theo đúng lời này.", { name: open.tokenName })}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 text-sm">
              {open.kind === "run" && <span>{tr("Quy trình: {id}", { id: open.body.workflow ?? "" })}</span>}
              <span className="font-mono text-xs">{open.body.cwd}</span>
              <CodeBlock className="max-h-80" data-testid="api-request-text">
                {open.kind === "run" ? open.body.task : open.body.prompt}
              </CodeBlock>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(null)}>
                {tr("Đóng")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {running && (
        <StartDialog
          fixed={running.fixed}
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
