import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { assignedTo, jiraProject, type AssignStore } from "@/lib/assign";
import { tr } from "@/lib/i18n";
import type { JiraConfig, Monitor } from "@/lib/monitor";
import { assignKey, type Ticket, type TicketDetail, type TicketScope, type TicketSource } from "@/lib/tickets";
import { safeUrl } from "@/lib/trace";
import { readTicket, useTickets } from "@/lib/useTickets";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";

type Props = {
  /** The pane is showing: tickets are read only then. */
  active: boolean;
  repos: string[];
  jira: JiraConfig | null;
  monitors: Monitor[];
  lastRun: Record<string, number>;
  assigns: AssignStore;
  /** Gives the ticket to an agent: opens the dialog on this repo with the ticket's text. */
  onAssign: (ticket: Ticket, detail: TicketDetail | null, repo: string) => void;
};

const SCOPES: { id: TicketScope; label: string }[] = [
  { id: "assigned", label: "Giao cho tôi" },
  { id: "created", label: "Tôi tạo" },
  { id: "open", label: "Tất cả mở" },
];
const SOURCE_NAME: Record<TicketSource, string> = { jira: "Jira", github: "GitHub", gitlab: "GitLab" };
const side = "cursor-pointer rounded-lg px-2 py-1.5 text-left text-[12.5px] aria-pressed:bg-muted hover:bg-muted/50";

/**
 * The tasks of the user, as in Orca's Tasks page: open tickets of Jira, GitHub and GitLab, each with a way to give it to an
 * agent. It reads with the tools of Settings › Integrations and the signed-in gh and glab, and never writes to them.
 */
export function TasksView({ active, repos, jira, monitors, lastRun, assigns, onAssign }: Props) {
  const [scope, setScope] = useState<TicketScope>("assigned");
  const [sources, setSources] = useState<Record<TicketSource, boolean>>({ jira: true, github: true, gitlab: true });
  const [repoFilter, setRepoFilter] = useState("");
  const { tickets, errors, loading, at, reload } = useTickets({ repos, jira, scope, active, monitors, lastRun });
  const repoOf = (t: Ticket) => t.repo ?? assigns.jiraRepo[jiraProject(t.key) ?? ""] ?? repos[0] ?? "";
  const shown = tickets.filter((t) => sources[t.source] && (!repoFilter || repoOf(t) === repoFilter));
  const [pick, setPick] = useState<string | null>(null);
  const idOf = (t: Ticket) => `${t.source}|${t.repo ?? ""}|${t.key}`;
  const current = shown.find((t) => idOf(t) === pick) ?? shown[0];
  const [detail, setDetail] = useState<{ id: string; value: TicketDetail | null; error?: string } | null>(null);
  useEffect(() => {
    if (!current) return;
    const id = idOf(current);
    let live = true;
    readTicket(repoOf(current), jira, current.source, current.key).then(
      (d) => live && setDetail({ id, value: d }),
      (e) => live && setDetail({ id, value: null, error: String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current && idOf(current)]);
  const given = current ? assignedTo(assigns, assignKey(repoOf(current), current.key)) : undefined;
  const text = detail && current && detail.id === idOf(current) ? detail : null;

  return (
    <div className="@container absolute inset-0 overflow-auto bg-background p-4">
      <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-3 @3xl:grid-cols-[13rem_minmax(16rem,1fr)_minmax(18rem,1.2fr)]">
        <aside aria-label={tr("Bộ lọc việc")} className="flex flex-col gap-1 rounded-xl border bg-card p-2.5 text-xs">
          <b className="px-1 text-sm">{tr("Việc")}</b>
          <span className="mt-1 px-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{tr("Phạm vi")}</span>
          {SCOPES.map((s) => (
            <button key={s.id} type="button" aria-pressed={scope === s.id} onClick={() => setScope(s.id)} className={side}>
              {tr(s.label)}
            </button>
          ))}
          <span className="mt-2 px-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{tr("Nguồn")}</span>
          {(Object.keys(SOURCE_NAME) as TicketSource[]).map((k) => (
            <label key={k} className="flex items-center gap-2 px-1 py-0.5">
              <input type="checkbox" checked={sources[k]} onChange={(e) => setSources({ ...sources, [k]: e.target.checked })} />
              {SOURCE_NAME[k]} <span className="text-muted-foreground">{tickets.filter((t) => t.source === k).length}</span>
            </label>
          ))}
          <span className="mt-2 px-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{tr("Repo")}</span>
          <select
            aria-label={tr("Repo")}
            className="h-8 rounded-lg border bg-background px-2"
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
          >
            <option value="">{tr("Tất cả repo")}</option>
            {repos.map((r) => (
              <option key={r} value={r}>
                {basename(r)}
              </option>
            ))}
          </select>
          <Button size="xs" variant="outline" className="mt-2 w-fit" onClick={() => void reload()} disabled={loading}>
            <RefreshCw data-icon="inline-start" className={cn(loading && "animate-spin")} />
            {tr("Tải lại")}
          </Button>
          <span className="px-1 text-[11px] text-muted-foreground">
            {at ? tr("Đọc lúc {time}. Tự đọc lại khi Monitor issue của repo chạy.", { time: new Date(at).toLocaleTimeString() }) : tr("Chưa đọc.")}
          </span>
        </aside>

        <section aria-label={tr("Danh sách việc")} className="flex flex-col gap-1.5">
          {errors.map((e) => (
            <p key={e} role="alert" className="rounded-lg border border-state-error/40 px-2.5 py-1.5 text-xs text-state-error">
              {e}
            </p>
          ))}
          {shown.length === 0 && !loading && (
            <p className="rounded-xl border border-dashed p-4 text-xs text-muted-foreground">
              {tr("Không có việc nào. Cần Jira ở Cài đặt › Tích hợp, hoặc repo GitHub/GitLab có gh/glab đã đăng nhập.")}
            </p>
          )}
          {shown.map((t) => {
            const a = assignedTo(assigns, assignKey(repoOf(t), t.key));
            return (
              <button
                key={idOf(t)}
                type="button"
                aria-current={t === current}
                data-ticket={t.key}
                onClick={() => setPick(idOf(t))}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-xl border bg-card px-2.5 py-2 text-left hover:bg-muted/40",
                  t === current && "border-ring",
                )}
              >
                <span className="font-mono text-[11.5px] whitespace-nowrap text-muted-foreground">{t.key}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-semibold">{t.title}</span>
                  <span className="block text-[11.5px] text-muted-foreground">
                    {SOURCE_NAME[t.source]} · {t.repo ? basename(t.repo) : basename(repoOf(t)) || "—"} · {t.state}
                    {t.labels.length > 0 && ` · ${t.labels.join(", ")}`}
                  </span>
                </span>
                {a && (
                  <span className="rounded-full border border-state-busy/40 px-2 text-[11px] text-state-busy">
                    {a.jobId ? tr("đã giao · job {id}", { id: a.jobId }) : tr("đã giao")}
                  </span>
                )}
              </button>
            );
          })}
        </section>

        <section aria-label={tr("Chi tiết việc")} className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3">
          {!current ? (
            <p className="text-xs text-muted-foreground">{tr("Chọn một việc ở bên trái.")}</p>
          ) : (
            <>
              <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                {current.key}
                <span className="rounded-full border px-2 text-[11px] font-normal text-muted-foreground">{current.state}</span>
              </h3>
              <div className="text-sm font-medium">{current.title}</div>
              <p role="note" className="rounded-lg border border-state-waiting/45 bg-state-waiting/8 px-2.5 py-1.5 text-xs text-state-waiting">
                {tr("Nội dung do người khác viết. Đọc trước khi giao: agent nhận nó như một phần của prompt.")}
              </p>
              <pre aria-label={tr("Mô tả")} className="max-h-56 overflow-auto rounded-lg border bg-background p-2.5 font-mono text-xs whitespace-pre-wrap">
                {text ? text.value?.body || tr("(không có mô tả)") : detail?.error ? detail.error : tr("Đang đọc…")}
              </pre>
              {given && <span className="text-xs text-muted-foreground">{tr("Đã giao ngày {date}.", { date: new Date(given.at).toLocaleString() })}</span>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onAssign(current, text?.value ?? null, repoOf(current))}>
                  {tr("Giao cho agent…")}
                </Button>
                {safeUrl(current.url) && (
                  <Button size="sm" variant="outline" asChild>
                    <a href={safeUrl(current.url)!} target="_blank" rel="noreferrer">
                      {tr("Mở link")}
                    </a>
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
