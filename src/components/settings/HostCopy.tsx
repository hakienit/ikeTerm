// "Lưu lên host" under the workflow editor (docs/v4-quality-gates-spec.md 13.6): whether the host's copy is the saved one, and a put the
// owner confirms after seeing what changes. Every text from the host is a JSX text child.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PickSelect } from "@/components/PickSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { FrameworkWorkflow, Role } from "@/lib/framework";
import { hostArgs } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import type { RemoteHost } from "@/lib/remoteHosts";
import { visible } from "@/lib/transcript";
import { useHostLook, useNodeCount, type HostLookApi } from "@/lib/useHostLook";
import { cn } from "@/lib/utils";
import { asHostError } from "@/lib/viec";
import { hasCondition, hostLine, putArgs, putChanges, putLines, putRoles, sameWorkflow, type PutLine } from "@/lib/workflowPut";
import { LOCAL_HOST, WORKFLOWS_CHANGED } from "@/lib/workflows";

type Asking = { lines: PutLine[]; args: ReturnType<typeof putArgs> };

export function HostCopy({
  workflow,
  roles,
  unsaved,
  local,
}: {
  /** The saved copy: it is what a put sends. */
  workflow: FrameworkWorkflow;
  roles: Role[];
  unsaved: boolean;
  /** The look at this machine's host, which the editor also needs. */
  local: HostLookApi;
}) {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<{ said: string; of: FrameworkWorkflow } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const state = useRef<HTMLParagraphElement>(null);
  const remote = useHostLook(hostId === LOCAL_HOST ? null : hostId, workflow.id);
  const host = hostId === LOCAL_HOST ? local : remote;
  useEffect(() => {
    invoke<RemoteHost[]>("remote_hosts").then(
      (all) => setHosts(Array.isArray(all) ? all : []),
      () => {},
    );
  }, []);

  const look = host.read && "look" in host.read ? host.read.look : undefined;
  // only a graph has a limit, so only for one is the number asked
  const nodes = useNodeCount(workflow, !!look?.graph || hasCondition(workflow));
  const line = hostLine(host.read, workflow, unsaved, roles, nodes);
  // a refusal is of one saved copy, and says nothing once the host holds that copy
  const there = host.read && "look" in host.read ? host.read.look.workflow : undefined;
  const refused = refusal?.of === workflow && !(there && sameWorkflow(workflow, there, look?.graph)) ? refusal.said : null;
  const name = hosts.find((h) => h.id === hostId)?.name ?? "";
  /** The host inside a sentence; `first` when the sentence begins with it. */
  const where = (first: boolean) => (hostId !== LOCAL_HOST ? name : first ? tr("Máy này") : tr("máy này"));
  const off = !!line.blocked || saving;

  function ask() {
    if (!host.read || !("look" in host.read)) return;
    const { look } = host.read;
    const used = putRoles(workflow, look);
    const named = (ids: string[]) => ids.map((id) => roles.find((r) => r.id === id)?.name ?? id);
    setRefusal(null);
    setAsking({
      lines: putLines(tr, putChanges(workflow, look.workflow, look.graph), { added: named(used.added), kept: named(used.kept) }, workflow.name),
      args: putArgs(workflow, roles, look.workflow),
    });
  }

  async function put({ args }: Asking) {
    setSaving(true);
    try {
      await invoke("host_workflow_put", { ...hostArgs(hostId), args });
      await host.again();
    } catch (e) {
      const { code, message } = asHostError(e);
      // read again before a word of failure: a put whose answer was lost did arrive, and the next question is of the copy as it is now
      await host.again();
      // an older host is what the line itself then says
      if (code !== "host_too_old") setRefusal({ said: message, of: workflow });
    } finally {
      // whatever the answer: a put whose answer was lost did arrive
      window.dispatchEvent(new CustomEvent(WORKFLOWS_CHANGED, { detail: hostId }));
      setSaving(false);
      setAsking(null);
    }
  }

  return (
    <section aria-label={tr("Bản trên host")} data-testid="host-copy" className="flex flex-col gap-2 border-t pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        {hosts.length > 0 && (
          <div className="w-48 max-w-full">
            <PickSelect
              value={hostId}
              onChange={(id) => (setHostId(id), setRefusal(null))}
              label={tr("Máy")}
              options={[[LOCAL_HOST, tr("Máy này")] as [string, string], ...hosts.map((h) => [h.id, h.name] as [string, string])]}
            />
          </div>
        )}
        <p
          ref={state}
          tabIndex={-1}
          role="status"
          className={cn(
            "min-w-0 flex-1 rounded-md break-words outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            line.error ? "text-state-error" : line.put ? "text-state-waiting" : "text-muted-foreground",
          )}
        >
          {line.error !== undefined ? visible(line.error) : tr(line.key!, { ...line.params, host: where(line.key!.startsWith("{host}")) })}
        </p>
        {line.retry && (
          <Button type="button" size="xs" variant="outline" onClick={() => (setRefusal(null), state.current?.focus(), host.retry())}>
            {tr("Thử lại")}
          </Button>
        )}
        {line.put && (
          <Button
            ref={button}
            type="button"
            size="sm"
            variant="outline"
            // off without `disabled`, which would throw the focus away
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={off}
            onClick={() => !off && ask()}
          >
            {tr("Lưu lên host")}
          </Button>
        )}
      </div>
      {line.blocked && <p className="text-muted-foreground">{tr(line.blocked, line.params)}</p>}
      {refused && (
        <Alert variant="error" role="alert">
          <AlertDescription className="text-xs break-words text-state-error">{visible(refused)}</AlertDescription>
        </Alert>
      )}

      <Dialog open={!!asking} onOpenChange={(open) => !open && !saving && setAsking(null)}>
        {asking && (
          <DialogContent
            showCloseButton={false}
            data-testid="host-copy-ask"
            className="sm:max-w-lg"
            // after a put the button is gone: the line takes the focus
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              (button.current ?? state.current)?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle className="break-words">{tr("Lưu {name} lên {host}?", { name: visible(workflow.name), host: where(false) })}</DialogTitle>
            </DialogHeader>
            <ul
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long list is scrolled with the arrow keys
              tabIndex={0}
              className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {asking.lines.map((l, i) => (
                <li key={i} className={cn("break-words", l.warn && "text-state-waiting")}>
                  {l.text}
                </li>
              ))}
            </ul>
            <DialogDescription className="text-xs">
              {tr("Quy tắc tự động đang dùng quy trình này phải được duyệt lại. Lần chạy đang đi giữ bản cũ.")}
            </DialogDescription>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setAsking(null)}>
                {tr("Hủy")}
              </Button>
              <Button type="button" data-testid="host-copy-yes" disabled={saving} onClick={() => void put(asking)}>
                {saving ? tr("Đang lưu…") : tr("Lưu lên host")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
