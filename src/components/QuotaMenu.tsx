import { useEffect, useRef, useState } from "react";
import { Floating } from "@/components/ui/floating";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, ChartColumn, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr, useLang } from "@/lib/i18n";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import type { AccountQuota, ClaudeAccount, Quotas } from "@/types";
import { toast } from "@/lib/toast";
import { elapsed } from "@/components/AgentStatus";

const REFRESH_MS = 2 * 60_000;

/** When a window resets: the time today, else the weekday and date too, so a 7-day reset says which day. */
export function resetTime(iso: string, lang: string, now = new Date()): string {
  const at = new Date(iso);
  const locale = lang === "en" ? "en-GB" : "vi-VN";
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString(locale, { weekday: "short", day: "2-digit", month: "2-digit" })} ${time}`;
}

/** Used-percent bar for one window: label, bar, percent and when it resets. */
function Bar({ label, win }: { label: string; win: { usedPercent: number; resetsAt: string | null } | null }) {
  const lang = useLang();
  if (!win) return <span className="text-xs text-muted-foreground">{label} —</span>;
  const hot = win.usedPercent >= 80;
  return (
    <span className="flex items-center gap-2 text-xs tabular-nums">
      <span className="w-10 text-muted-foreground">{label}</span>
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full", hot ? "bg-destructive" : "bg-primary")} style={{ width: `${win.usedPercent}%` }} />
      </span>
      <span className={cn("w-9 text-right", hot && "text-destructive")}>{Math.round(win.usedPercent)}%</span>
      {win.resetsAt && <span className="text-muted-foreground">{tr("reset {time}", { time: resetTime(win.resetsAt, lang) })}</span>}
    </span>
  );
}

/** Small progress ring for one window; red from 80%, like the bars. */
function Ring({ percent }: { percent: number }) {
  const c = 2 * Math.PI * 6;
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
      <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2.5"
        strokeDasharray={`${(percent / 100) * c} ${c}`}
        className={percent >= 80 ? "stroke-destructive" : "stroke-primary"}
      />
    </svg>
  );
}

function statusText(q: AccountQuota | undefined): string | null {
  if (!q) return tr("Đang đọc quota…");
  if (q.status === "expired") return tr("Token hết hạn. Claude Code sẽ tự làm mới khi bạn dùng tài khoản này.");
  if (q.status === "unreadable") return tr("Không đọc được token của tài khoản này.");
  if (q.status === "error") return tr("Không lấy được quota lúc này.");
  return null;
}

type Props = {
  accounts: ClaudeAccount[];
  /** config_dir of the account claude tabs use now, or null for the system one. */
  inUse: string | null;
  onDetails: () => void;
  onManage: () => void;
};

/**
 * Top bar quota: an icon; a click shows every account's quota,
 * a button to switch to another (restarts the Claude tabs), and links to Usage and Accounts in Settings.
 * The bar shows the in-use account's windows beside the icon, so quota is read every 2 minutes
 * (Rust caches it as long, so the endpoint is asked at most once per window).
 */
export function QuotaMenu({ accounts, inUse, onDetails, onManage }: Props) {
  const [open, setOpen] = useState(false);
  const lang = useLang();
  const [quotas, setQuotas] = useState<Record<string, AccountQuota>>({});
  /** When the refresh button may be used again (ms). Rust allows one refresh per 2 minutes. */
  const [refreshAt, setRefreshAt] = useState(0);
  /** When the shown quota was read from the endpoint (ms); Rust may answer from its cache. */
  const [readAt, setReadAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const apply = (q: Quotas) => {
    setQuotas(Object.fromEntries(q.accounts.map((a) => [a.configDir, a])));
    setRefreshAt(Date.now() + q.refreshInSecs * 1000);
    setReadAt(Date.now() - q.ageSecs * 1000);
    setNow(Date.now());
  };

  usePoll(() => invoke<Quotas>("account_quotas", { refresh: false }), apply, [], REFRESH_MS);
  // A clock for the countdown, only while the panel is open.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  const waitSecs = Math.max(0, Math.ceil((refreshAt - now) / 1000));
  const ago = elapsed(readAt, now);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const current = accounts.find((a) => (inUse ? a.configDir === inUse : a.source === "system")) ?? accounts[0];
  const currentQuota = current ? quotas[current.configDir] : undefined;
  const q = currentQuota?.quota;
  const chips = q
    ? [["5h", q.fiveHour], ["7d", q.sevenDay], ...q.scoped.map((s) => [s.name, s.window] as const)].filter(
        (c): c is [string, NonNullable<typeof q.fiveHour>] => !!c[1],
      )
    : [];

  return (
    <div ref={root} className="relative min-w-0 shrink">
      <Button
        variant="ghost"
        size={chips.length ? "sm" : "icon-sm"}
        className={cn(
          "border-border",
          chips.length > 0 && "max-w-full min-w-0 shrink justify-start gap-2 overflow-hidden px-2 text-xs tabular-nums",
          // Same "on" look as the other top bar toggles while the popover is open;
          // aria-expanded: beats the ghost variant's own aria-expanded:bg-muted.
          "aria-expanded:border-primary/40 aria-expanded:bg-primary/20 aria-expanded:text-primary aria-expanded:hover:bg-primary/25",
        )}
        aria-label={tr("Tài khoản & quota")}
        title={tr("Tài khoản & quota")}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {/* a chip may be cut off on a narrow bar (the button shrinks, IKE-334): the icon carries the warning too */}
        <ChartColumn className={cn(!open && chips.some(([, win]) => win.usedPercent >= 80) && "text-destructive")} />
        {chips.map(([label, win]) => (
          <span key={label} className={cn("flex items-center gap-1 @max-2xl:hidden", win.usedPercent >= 80 && "text-destructive")}>
            <Ring percent={win.usedPercent} />
            <span className="text-foreground">{label}</span> <span className="font-semibold">{Math.round(win.usedPercent)}%</span>
          </span>
        ))}
      </Button>
      {open && (
        <Floating role="dialog" aria-label={tr("Tài khoản & quota")} className="absolute right-0 z-50 mt-1 w-[26rem] rounded-xl p-3">
          <div className="flex items-center justify-between pb-2">
            <span className="text-sm font-medium">{tr("Quota")}</span>
            {readAt > 0 && (
              <span className="ml-auto mr-1 text-xs text-muted-foreground tabular-nums">{ago ? tr("{time} trước", { time: ago }) : tr("vừa xong")}</span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={tr("Làm mới")}
              title={
                waitSecs > 0
                  ? tr("Làm mới được sau {min}:{sec}", { min: Math.floor(waitSecs / 60), sec: String(waitSecs % 60).padStart(2, "0") })
                  : tr("Làm mới")
              }
              disabled={waitSecs > 0}
              onClick={() =>
                void invoke<Quotas>("account_quotas", { refresh: true }).then(apply, (e) =>
                  toast.error(tr("Không làm mới được hạn mức: {error}", { error: String(e) })),
                )
              }
            >
              <RefreshCw />
            </Button>
          </div>
          {current && (
            <div className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-2.5">
              <span className="flex items-center justify-between text-sm font-medium">
                {current.email ?? tr("chưa đăng nhập")}
                <span className="text-xs font-normal text-primary">{tr("Đang dùng")}</span>
              </span>
              <Bar label="5h" win={currentQuota?.quota?.fiveHour ?? null} />
              <Bar label="7d" win={currentQuota?.quota?.sevenDay ?? null} />
              {currentQuota?.quota?.scoped.map((s) => (
                <Bar key={s.name} label={s.name} win={s.window} />
              ))}
              {currentQuota?.quota?.resets.map((g, i) => (
                <span key={i} className="flex items-center gap-2 text-xs tabular-nums">
                  <span className="text-muted-foreground">{g.label ?? tr("Lượt reset")}</span>
                  <span className={cn(g.left > 0 && "text-primary")}>{tr("còn {left}/{total} lượt", { left: g.left, total: g.total })}</span>
                  {g.endsAt && <span className="text-muted-foreground">{tr("hết hạn {time}", { time: resetTime(g.endsAt, lang) })}</span>}
                </span>
              ))}
              {statusText(currentQuota) && <span className="text-xs text-muted-foreground">{statusText(currentQuota)}</span>}
            </div>
          )}
          <Button type="button" variant="ghost" size="default" onClick={onDetails} className="mt-2 w-full items-center justify-between text-sm h-auto p-2">
            {tr("Usage details & history")}
            <ChevronRight className="size-4" />
          </Button>
          <Button type="button" variant="ghost" size="default" onClick={onManage} className="w-full items-center justify-between text-sm h-auto p-2">
            <span className="flex items-center gap-2">
              <Users className="size-4" />
              {tr("Manage Accounts…")}
            </span>
            <ChevronRight className="size-4" />
          </Button>
        </Floating>
      )}
    </div>
  );
}
