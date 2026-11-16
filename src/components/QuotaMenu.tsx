import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, ChartColumn, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr, useLang } from "@/lib/i18n";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import type { AccountQuota, ClaudeAccount, Quotas } from "@/types";

const REFRESH_MS = 5 * 60_000;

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
      <span className="w-6 text-muted-foreground">{label}</span>
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full", hot ? "bg-destructive" : "bg-primary")} style={{ width: `${win.usedPercent}%` }} />
      </span>
      <span className={cn("w-9 text-right", hot && "text-destructive")}>{Math.round(win.usedPercent)}%</span>
      {win.resetsAt && <span className="text-muted-foreground">{tr("reset {time}", { time: resetTime(win.resetsAt, lang) })}</span>}
    </span>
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
  onSwitch: (configDir: string | null, name: string) => void;
  onDetails: () => void;
  onManage: () => void;
};

/**
 * Top bar quota: an icon; a click shows every account's quota,
 * a button to switch to another (restarts the Claude tabs), and links to Usage and Accounts in Settings.
 * Quota is read only while the panel is open, at most every 5 minutes.
 */
export function QuotaMenu({ accounts, inUse, onSwitch, onDetails, onManage }: Props) {
  const [open, setOpen] = useState(false);
  const [quotas, setQuotas] = useState<Record<string, AccountQuota>>({});
  /** When the refresh button may be used again (ms). Rust allows one refresh per 5 minutes. */
  const [refreshAt, setRefreshAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const apply = (q: Quotas) => {
    setQuotas(Object.fromEntries(q.accounts.map((a) => [a.configDir, a])));
    setRefreshAt(Date.now() + q.refreshInSecs * 1000);
  };

  usePoll(() => (open ? invoke<Quotas>("account_quotas", { refresh: false }) : null), apply, [open], REFRESH_MS);
  // A clock for the countdown, only while the panel is open.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  const waitSecs = Math.max(0, Math.ceil((refreshAt - now) / 1000));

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

  return (
    <div ref={root} className="relative">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={tr("Tài khoản & quota")}
        title={tr("Tài khoản & quota")}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChartColumn />
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label={tr("Tài khoản & quota")}
          className="absolute right-0 z-50 mt-1 w-[26rem] rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between pb-2">
            <span className="text-sm font-medium">{tr("Quota")}</span>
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
              onClick={() => void invoke<Quotas>("account_quotas", { refresh: true }).then(apply)}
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
              {statusText(currentQuota) && <span className="text-xs text-muted-foreground">{statusText(currentQuota)}</span>}
            </div>
          )}
          {accounts
            .filter((a) => a !== current)
            .map((a) => {
              const q = quotas[a.configDir];
              return (
                <div key={a.id} className="mt-2 flex flex-col gap-1.5 rounded-lg border p-2.5">
                  <span className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{a.email ?? tr("chưa đăng nhập")}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`${tr("Dùng")} ${a.email ?? a.configDir}`}
                      onClick={() => onSwitch(a.source === "system" ? null : a.configDir, a.email ?? a.configDir)}
                    >
                      {tr("Dùng")}
                    </Button>
                  </span>
                  <Bar label="5h" win={q?.quota?.fiveHour ?? null} />
                  <Bar label="7d" win={q?.quota?.sevenDay ?? null} />
                  {statusText(q) && <span className="text-xs text-muted-foreground">{statusText(q)}</span>}
                </div>
              );
            })}
          <button type="button" onClick={onDetails} className="mt-2 flex w-full items-center justify-between rounded-md px-2 py-2 text-sm hover:bg-muted">
            {tr("Usage details & history")}
            <ChevronRight className="size-4" />
          </button>
          <button type="button" onClick={onManage} className="flex w-full items-center justify-between rounded-md px-2 py-2 text-sm hover:bg-muted">
            <span className="flex items-center gap-2">
              <Users className="size-4" />
              {tr("Manage Accounts…")}
            </span>
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
