import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { HostChip } from "@/components/WorkflowRunsView";
import { PickSelect } from "@/components/PickSelect";
import { Alert } from "@/components/ui/alert";
import { executionsOf } from "@/lib/hostTasks";
import { tr } from "@/lib/i18n";
import type { TaskObserved } from "@/lib/tasks";
import { useHostTasks } from "@/lib/useHostTasks";
import { LOCAL_HOST } from "@/lib/workflows";
import { cn } from "@/lib/utils";

const LABEL: Record<TaskObserved, string> = { new: "Chưa chạy", running: "Đang chạy", succeeded: "Xong", failed: "Hỏng", cancelled: "Đã hủy" };
const TONE: Record<TaskObserved, "busy" | "error" | "outline"> = { new: "outline", running: "busy", succeeded: "busy", failed: "error", cancelled: "outline" };
const when = (iso: string) => new Date(iso).toLocaleString();

/** The Tasks of one host (this machine's or a remote one in Settings), read-only: the Task, and what ran for it (IKE-168). */
export function HostTasksView({ epoch }: { epoch: number }) {
  const w = useHostTasks(epoch);
  const hostName = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (w.hosts.find((h) => h.id === id)?.name ?? id));
  const remote = w.hosts.filter((h) => h.id !== LOCAL_HOST);
  const current = w.hosts.find((h) => h.id === w.hostId);

  return (
    <div className="grid gap-3" data-testid="host-tasks">
      <div className="flex flex-wrap items-center gap-2">
        {remote.length > 0 && <PickSelect value={w.hostId} onChange={w.setHostId} label={tr("Host")} options={w.hosts.map((h) => [h.id, hostName(h.id)])} />}
        {remote.map((h) => (
          <HostChip key={h.id} name={h.name} state={h.state} onRetry={() => w.reconnect(h.id)} />
        ))}
      </div>
      {w.error && <Alert variant="destructive">{w.error}</Alert>}
      {!w.connected ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Chưa nối được host {name}", { name: hostName(w.hostId) })}</EmptyTitle>
            <EmptyDescription>{current?.state.error ?? current?.state.message ?? tr("Đang nối. Task hiện ra khi nối được.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : w.tasks === null ? null : w.tasks.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Host này chưa có Task nào")}</EmptyTitle>
            <EmptyDescription>{tr("Task do bạn giao cho agent hiện ở đây. Bước của quy trình xem ở màn Quy trình.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid grid-cols-[minmax(230px,330px)_1fr] items-start gap-4">
          <div className="grid gap-1.5">
            {w.tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`task-${t.id}`}
                onClick={() => w.select(t.id)}
                className={cn("rounded-lg border bg-card p-2.5 text-left", w.selected === t.id && "border-primary")}
              >
                <span className="flex items-center gap-2 text-sm">
                  <span className="truncate font-semibold">{t.title}</span>
                  <Badge variant={TONE[t.observed]} className="ml-auto shrink-0">
                    {tr(LABEL[t.observed])}
                  </Badge>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">{when(t.updatedAt)}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0">
            {!w.detail ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr("Chọn một Task để xem nó và các lần chạy.")}</p>
            ) : (
              <div className="grid gap-3" data-testid="task-detail">
                <div>
                  <h3 className="text-base font-semibold">{w.detail.task.title}</h3>
                  <p className="text-xs text-muted-foreground">
                    {hostName(w.hostId)} · {w.detail.task.cwd} · {when(w.detail.task.createdAt)}
                  </p>
                </div>
                <Card size="sm" className="py-1.5 text-xs">
                  <span className="whitespace-pre-wrap">{w.detail.task.prompt}</span>
                </Card>
                <div className="grid gap-2">
                  <span className="text-sm font-semibold">{tr("Các lần chạy")}</span>
                  {w.detail.executions.length === 0 && <p className="text-xs text-muted-foreground">{tr("Chưa chạy lần nào.")}</p>}
                  {executionsOf(w.detail.executions).map((e) => (
                    <Card key={e.id} size="sm" className="gap-1 py-1.5 text-xs" data-testid={`task-exec-${e.attempt}`}>
                      <span className="font-semibold">
                        {tr("Lần {n}", { n: e.attempt })} · {tr(e.state)}
                      </span>
                      {e.failure && <span className="text-state-error">{e.failure}</span>}
                      {e.result && <span className="whitespace-pre-wrap">{e.result}</span>}
                    </Card>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
