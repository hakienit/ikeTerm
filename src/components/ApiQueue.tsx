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
import type { ApiQueueState, ApiRequest } from "@/lib/useApiRequests";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

/** A request decided by someone else meanwhile (another Desktop, a click before): no error, the list is read again. */
const decided = (e: unknown) => String(e).includes("decided already");

/** Agents › Task: what scripts asked through the local API, waiting for the user (Phase 7, A2). A Task is made on approval; a run is
 * approved in the Run workflow dialog, where the user picks how its steps run. */
/** A proposal of the phone bot, or of one phone of the phone page, is filed under a pseudo token: it is no API token. */
const byPhone = (r: ApiRequest) => r.tokenId === "phone-bot" || r.tokenId.startsWith("phone-web:");
/** Who asked, as the queue says it: the bot, a phone by the name it was paired with, or an API token. */
const askedBy = (r: ApiRequest) =>
  r.tokenId === "phone-bot" ? tr("Bot điện thoại") : byPhone(r) ? tr("điện thoại {name}", { name: r.tokenName }) : r.tokenName;

export function ApiQueue({ api, fw, repos }: { api: ApiQueueState; fw: Framework; repos: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ApiRequest | null>(null);
  const [running, setRunning] = useState<{ r: ApiRequest; fixed: FixedRun; workflows: WorkflowSummary[] } | null>(null);
  // an error is about the request it was for: a request that comes later starts clean
  const ids = useRef(new Set<string>());
  useEffect(() => {
    if (api.pending.some((r) => !ids.current.has(r.id))) setError(null);
    ids.current = new Set(api.pending.map((r) => r.id));
  }, [api.pending]);
  // a failed approval of the last request is still told: the queue stays for its error
  if (!api.on || (api.pending.length === 0 && !error)) return null;

  async function act(r: ApiRequest, f: () => Promise<unknown>) {
    setBusy(r.id);
    setError(null);
    try {
      await f();
    } catch (e) {
      if (!decided(e)) setError(String(e));
    } finally {
      setBusy(null);
      await api.reload();
    }
  }
  async function approve(r: ApiRequest) {
    if (r.kind === "task") return act(r, () => invoke("api_request_approve", { id: r.id }));
    setError(null);
    try {
      const [whole, workflows] = await Promise.all([invoke<ApiRequest>("api_request_get", { id: r.id }), invoke<WorkflowSummary[]>("workflow_list")]);
      const b = whole.body;
      setRunning({
        r,
        workflows,
        fixed: {
          workflow: b.workflow ?? "",
          task: b.task ?? "",
          ticket: b.ticket ?? "",
          cwd: b.cwd ?? "",
          from: byPhone(r) ? askedBy(r) : `${r.tokenName} (API)`,
        },
      });
    } catch (e) {
      setError(String(e));
    }
  }
  async function show(r: ApiRequest) {
    try {
      setOpen(await invoke<ApiRequest>("api_request_get", { id: r.id }));
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="grid gap-2" data-testid="api-queue">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{tr("Yêu cầu từ API và bot điện thoại")}</span>
      {error && <Alert variant="destructive">{error}</Alert>}
      {api.pending.map((r) => (
        <Alert key={r.id} variant="warning" data-testid={`api-request-${r.id}`}>
          <AlertTitle className="flex items-center gap-2">
            <Badge variant="outline">{r.kind === "run" ? tr("Chạy quy trình") : tr("Task")}</Badge>
            <span className="truncate">{r.kind === "run" ? r.body.task : r.body.title}</span>
          </AlertTitle>
          <AlertDescription className="flex items-center gap-3 text-xs">
            <span className="min-w-0 truncate">
              {tr("từ {name}", { name: askedBy(r) })} · <span className="font-mono">{r.body.cwd}</span>
              {r.body.cwd && !repos.includes(r.body.cwd) && <span className="ml-1 text-state-waiting">· {tr("không phải repo bạn đã mở")}</span>}
            </span>
            <span className="ml-auto flex shrink-0 gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => void show(r)}>
                {tr("Xem")}
              </Button>
              <Button size="xs" variant="outline" disabled={busy === r.id} onClick={() => void act(r, () => invoke("api_request_reject", { id: r.id }))}>
                {tr("Từ chối")}
              </Button>
              <Button size="xs" disabled={busy === r.id} onClick={() => void approve(r)}>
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
                {byPhone(open)
                  ? tr("Từ {name}. Đọc kỹ trước khi duyệt: agent làm theo đúng lời này.", { name: askedBy(open) })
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
          hosts={[{ id: LOCAL_HOST, name: tr("Máy này"), state: { state: "connected" } }]}
          workflowsOf={() => running.workflows}
          needsFramework={[]}
          onImport={async () => {}}
          error={error}
          onClose={() => setRunning(null)}
          onStart={async (_host, workflow, task, cwd, o) => {
            const w = fw.workflows.find((x) => x.id === workflow) ?? { id: workflow, stages: [] };
            const r = running.r;
            await act(r, () => invoke("api_request_approve", { id: r.id, run: runArgs(w, task, cwd, fw, cwd, o).start }));
            setRunning(null);
          }}
        />
      )}
    </div>
  );
}
