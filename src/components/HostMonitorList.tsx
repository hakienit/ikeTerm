import { CircleAlert, Ellipsis, Pencil, Play, ShieldCheck, Trash2, Webhook } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { confirmDialog } from "@/components/ConfirmHost";
import { KindIcon, ToolTag } from "@/components/MonitorPanel";
import { AutomaticStopBanner } from "@/components/AutomaticStopBanner";
import { RetryCostLine } from "@/components/RetryCostLine";
import { residualShown, words as stopWords } from "@/lib/automaticStop";
import type { HostMonitorRow, HostMonitors } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import type { MonitorKind, MonitorTool } from "@/lib/monitor";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : tr("chưa chạy"));

/** What the rule of a monitor is now: none, waiting for its approval, on, or void since the monitor changed. */
function ruleState(m: HostMonitorRow["monitor"]): "none" | "waiting" | "on" | "void" {
  if (!m.rule) return "none";
  // a rule void for the fence has no hash left (the host cleared it), so it is read before the hash
  if (m.ruleVoid === "fence") return "void";
  if (m.ruleOn) return "on";
  return m.ruleHash ? "void" : "waiting";
}

/**
 * The monitors hosts run themselves (IKE-198), in the Monitor panel: each says its host, its last run and error, and its rule. The host
 * keeps them: a switch or a change goes to the host, as the monitor it keeps with that one field changed.
 */
export function HostMonitorList({ hm, onEdit }: { hm: HostMonitors; onEdit: (row: HostMonitorRow) => void }) {
  const act = (f: () => Promise<unknown>) => void f().catch((e) => toast.error(String(e)));
  const hostIds = [...new Set(hm.rows.map((r) => r.hostId))];
  const hostLabel = (id: string) => hm.rows.find((r) => r.hostId === id)?.hostName;
  return (
    <section aria-label={tr("Chạy trên host")} data-testid="host-monitors">
      <div className="mx-0.5 mt-3.5 mb-1.5 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">
        {tr("Chạy trên host")}
      </div>
      {hostIds.map((id) => {
        const view = hm.automatic[id];
        return view ? (
          <AutomaticStopBanner
            key={id}
            hostId={id}
            label={hostIds.length > 1 ? hostLabel(id) : undefined}
            shared={{ view, reload: () => void hm.readAutomatic(id) }}
          />
        ) : null;
      })}
      {hm.rows.map((row) => {
        const m = row.monitor;
        const auto = hm.automatic[row.hostId];
        const rule = ruleState(m);
        const dot = m.lastError ? "var(--state-error)" : m.on ? "var(--state-busy)" : "var(--muted-foreground)";
        return (
          <Card
            key={`${row.hostId}|${m.id}`}
            size="sm"
            data-testid={`host-monitor-${m.id}`}
            className={cn("my-1.5 grid grid-cols-[32px_1fr_auto] gap-x-2.5 gap-y-0.5", !m.on && "opacity-60", m.lastError && "border-state-error/45")}
          >
            <KindIcon kind={m.kind as MonitorKind} dot={dot} className="row-span-3" />
            <div className="flex min-w-0 items-center gap-2 text-(length:--text-compact) font-semibold">
              <span className="line-clamp-2 break-words" title={m.name}>
                {m.name}
              </span>
              <ToolTag tool={m.tool as MonitorTool} />
            </div>
            <div className="flex items-center gap-0.5">
              <Switch checked={m.on} onCheckedChange={(on) => act(() => hm.save(row.hostId, { ...m, on }))} aria-label={tr("Bật {name}", { name: m.name })} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={tr("Thao tác cho {name}", { name: m.name })}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => act(() => hm.run(row.hostId, m.id))}>
                    <Play />
                    {tr("Chạy ngay")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onEdit(row)}>
                    <Pencil />
                    {tr("Sửa…")}
                  </DropdownMenuItem>
                  {m.webhook && (
                    <DropdownMenuItem onSelect={() => hm.setWebhookOf({ hostId: row.hostId, id: m.id })}>
                      <Webhook />
                      {tr("Webhook…")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() =>
                      void confirmDialog(tr("Xoá monitor {name}? Các đề xuất của nó đang chờ duyệt sẽ bị từ chối.", { name: m.name }), {
                        title: tr("Xoá monitor"),
                        kind: "warning",
                        okLabel: tr("Xoá"),
                        cancelLabel: tr("Hủy"),
                      }).then((ok) => ok && act(() => hm.remove(row.hostId, m.id)))
                    }
                  >
                    <Trash2 />
                    {tr("Xoá")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{row.hostName}</span>
              <span className="truncate font-mono" title={m.repo}>
                {basename(m.repo)}
              </span>
              <span>{when(m.lastRun)}</span>
              {rule === "on" && (
                <Badge variant="outline">{tr("Tự chạy, tối đa {n}/giờ, model {model}", { n: m.rule!.perHour, model: m.rule!.model ?? tr("theo role") })}</Badge>
              )}
              {rule === "void" && (
                <Badge variant="waiting">
                  {m.ruleVoid === "fence"
                    ? stopWords(tr).voidFence
                    : m.ruleVoid === "workflow"
                      ? tr("Quy tắc mất hiệu lực: quy trình hoặc vai trò đã đổi")
                      : tr("Quy tắc mất hiệu lực")}
                </Badge>
              )}
              {rule === "waiting" && <Badge variant="waiting">{tr("Quy tắc chờ duyệt")}</Badge>}
              {m.webhook && (
                <Badge variant={m.webhookSecret && !m.webhookError ? "outline" : "waiting"} title={m.webhookError ?? undefined}>
                  <Webhook />
                  {m.webhookError
                    ? tr("Webhook không nghe được")
                    : !m.webhookSecret
                      ? tr("Webhook chưa có secret")
                      : m.webhookAt
                        ? tr("Webhook lúc {time}", { time: when(m.webhookAt) })
                        : tr("Webhook {source}", { source: m.webhook === "github" ? "GitHub" : "Linear" })}
                </Badge>
              )}
              {!!m.webhookRefused && <span>{tr("từ chối {count}", { count: m.webhookRefused })}</span>}
            </div>
            {(rule === "waiting" || rule === "void") && (
              <div className="col-span-2 mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1">
                  {tr("Duyệt thì host tự chạy {workflow} trong {folder}, không hỏi, tối đa {n} lần mỗi giờ, quyền {level}, model {model}.", {
                    workflow: row.workflowName,
                    folder: basename(m.repo),
                    n: m.rule!.perHour,
                    level: m.rule!.permissions?.deny?.includes("Edit") ? tr("chỉ đọc") : tr("đọc và sửa file"),
                    model: m.rule!.model ?? tr("theo role"),
                  })}
                </span>
                <Button size="xs" variant="outline" onClick={() => act(() => hm.approveRule(row.hostId, m.id, m.approvalHash))}>
                  <ShieldCheck />
                  {tr("Duyệt quy tắc")}
                </Button>
              </div>
            )}
            {(rule === "waiting" || rule === "void") && (
              <RetryCostLine key={m.approvalHash} hostId={row.hostId} workflow={m.workflow} seen={m} className="col-span-2 mt-1 text-xs text-state-waiting" />
            )}
            {(rule === "waiting" || rule === "void") && auto?.phase === "ready" && residualShown(auto.state) && (
              <p role="note" data-testid="residual-risk" className="col-span-2 mt-1 text-xs text-muted-foreground">
                {stopWords(tr).residual}
              </p>
            )}
            {m.lastError && (
              <div className="col-span-2 mt-1 flex items-start gap-2 text-xs text-state-error">
                <CircleAlert className="mt-px size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{m.lastError}</span>
              </div>
            )}
          </Card>
        );
      })}
    </section>
  );
}
