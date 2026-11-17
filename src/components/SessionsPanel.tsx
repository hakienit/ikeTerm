import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { History, Play, RefreshCw, Trash2, X } from "lucide-react";
import { confirmDialog } from "@/components/ConfirmHost";
import { AgentDot, elapsed, useNow } from "@/components/AgentStatus";
import { basename, tabDir } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { usePanelWidth } from "@/lib/panelWidth";
import { isClaudeCommand } from "@/lib/session";
import type { AgentInfo, PastSession, Tab, Worktree } from "@/types";

type Props = {
  repo: string;
  worktrees: Worktree[];
  /** Tabs of this repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  onOpen: (tab: Tab) => void;
  /** Closes a tab; a busy one asks first. */
  onCloseTab: (id: string) => void;
  onResume: (cwd: string, session: PastSession) => void;
  onClose: () => void;
};

/** Claude sessions of one repo, by worktree: the ones open in a tab, then past ones to resume. */
export function SessionsPanel({ repo, worktrees, tabs, agents, onOpen, onCloseTab, onResume, onClose }: Props) {
  const { width, handle } = usePanelWidth("iketerm.sessionsWidth", "right", 380, 300, 640);
  const now = useNow();
  const [query, setQuery] = useState("");
  const [past, setPast] = useState<Record<string, PastSession[]>>({});
  const [reload, setReload] = useState(0);
  async function trash(cwd: string, s: PastSession) {
    const ok = await confirmDialog(tr('Xóa session "{name}"? Transcript được chuyển vào Thùng rác.', { name: s.title }), {
      title: tr("Xóa session"),
      kind: "warning",
      okLabel: tr("Xóa"),
      cancelLabel: tr("Hủy"),
    });
    if (!ok) return;
    try {
      await invoke("session_trash", { cwd, sessionId: s.sessionId });
      setPast((p) => ({ ...p, [cwd]: (p[cwd] ?? []).filter((x) => x.sessionId !== s.sessionId) }));
      toast.success(tr('Đã chuyển session "{name}" vào Thùng rác.', { name: s.title }));
    } catch (e) {
      toast.error(String(e));
    }
  }
  const claudeTabs = tabs.filter((t) => isClaudeCommand(t.command));
  const openIds = claudeTabs.flatMap((t) => (agents[t.id]?.sessionId ? [agents[t.id].sessionId!] : []));
  const dirs = worktrees.filter((w) => !w.prunable).map((w) => w.path);
  // A resumed session leaves the past list on the next load, so the open ids are part of the key.
  const key = `${dirs.join("\n")}|${openIds.join(",")}|${reload}`;
  useEffect(() => {
    let live = true;
    Promise.all(
      dirs.map((cwd) =>
        invoke<PastSession[]>("past_sessions_in", { cwd, open: openIds }).then(
          (l) => [cwd, l] as const,
          (e) => {
            // One worktree failing still lists the others; the toast says which one is missing.
            toast.warning(tr("Không đọc được sessions của {dir}: {error}", { dir: basename(cwd), error: String(e) }));
            return [cwd, []] as const;
          },
        ),
      ),
    ).then((entries) => live && setPast(Object.fromEntries(entries)));
    return () => {
      live = false;
    };
  }, [key]);

  const q = query.trim().toLowerCase();
  const match = (text: string) => !q || text.toLowerCase().includes(q);
  const sections = worktrees
    .filter((w) => !w.prunable)
    .map((w) => ({
      w,
      open: claudeTabs.filter((t) => (tabDir(t) ?? repo) === w.path && match(`${t.title} ${t.topic ?? ""}`)),
      past: (past[w.path] ?? []).filter((s) => match(s.title)),
    }))
    .filter((s) => s.open.length > 0 || s.past.length > 0);

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Sessions")}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel sessions")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/40 active:bg-primary/60"
      />
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {tr("Sessions")} <span className="font-normal text-muted-foreground">· {basename(repo)}</span>
        </span>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Tải lại")} title={tr("Tải lại")} onClick={() => setReload((n) => n + 1)}>
          <RefreshCw />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel sessions")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="px-3 pt-3">
        <Input aria-label={tr("Lọc sessions")} placeholder={tr("Lọc theo tên…")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-4">
        {sections.length === 0 && (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <History className="size-7 opacity-60" />
            <span>{q ? tr("Không có session nào khớp.") : tr("Repo này chưa có session Claude nào.")}</span>
          </div>
        )}
        {sections.map(({ w, open, past }) => (
          <section key={w.path} aria-label={w.branch ?? basename(w.path)} className="my-2 rounded-xl border bg-card p-2.5">
            <div className="mb-1 truncate px-1 text-xs font-semibold text-muted-foreground" title={w.path}>
              {w.branch ?? basename(w.path)}
            </div>
            <ul className="flex flex-col">
              {open.map((t) => (
                <li key={t.id} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60">
                  <span className="flex shrink-0">
                    {t.exited ? <span className="text-xs text-muted-foreground">{tr("đã thoát")}</span> : <AgentDot agent={agents[t.id]} />}
                  </span>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-[13px]" title={tr("Mở tab")} onClick={() => onOpen(t)}>
                    {t.topic ?? t.title}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={tr("Đóng {name}", { name: t.topic ?? t.title })}
                    onClick={() => onCloseTab(t.id)}
                  >
                    <X />
                  </Button>
                </li>
              ))}
              {past.map((s) => (
                <li key={s.sessionId} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-muted/60">
                  <History aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground" title={s.title}>
                    {s.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{elapsed(s.modified, now) || tr("vừa xong")}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={tr("Resume {name}", { name: s.title })}
                    title={tr("Resume trong tab mới")}
                    onClick={() => onResume(w.path, s)}
                  >
                    <Play />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive"
                    aria-label={tr("Xóa session {name}", { name: s.title })}
                    title={tr("Xóa session")}
                    onClick={() => void trash(w.path, s)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
