import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, GitBranch, Search, SquareTerminal, Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ConfirmHost";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { tr } from "@/lib/i18n";
import { isClaudeCommand } from "@/lib/session";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { basename, tabDir } from "@/lib/worktrees";
import type { AgentInfo, PastSession, Tab, Worktree } from "@/types";

type Props = {
  /** Repo of the current view: "Repo này" narrows to it. */
  repo: string;
  /** Folder of the active tab: "Nhánh này" narrows to it. */
  dir: string | null;
  /** Worktrees of every repo in the sidebar, by repo root. */
  worktrees: Record<string, Worktree[]>;
  /** Tabs of every repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  onOpen: (tab: Tab) => void;
  onResume: (repo: string, cwd: string, session: PastSession) => void;
  onClose: () => void;
};

type Folder = { repo: string; path: string; branch: string | null };
type Row = Folder & { key: string; title: string; sessionId: string | null; modified: number | null; tab: Tab | null; past: PastSession | null };
type Digest = { messages: { role: string; text: string }[]; lastActivity: number | null };

const DAY = 86_400_000;
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function dayLabel(ms: number) {
  const days = Math.floor((new Date().setHours(24, 0, 0, 0) - ms) / DAY);
  return days === 0 ? tr("Hôm nay") : days === 1 ? tr("Hôm qua") : new Date(ms).toLocaleDateString();
}
function ago(ms: number | null) {
  if (!ms) return "—";
  const m = Math.floor((Date.now() - ms) / 60_000);
  if (m < 1) return tr("vừa xong");
  if (m < 60) return tr("{n} phút trước", { n: m });
  if (m < 1440) return tr("{n} giờ trước", { n: Math.floor(m / 60) });
  return tr("{n} ngày trước", { n: Math.floor(m / 1440) });
}

/** Claude sessions of every folder in the sidebar: the open ones (Enter goes to the tab), then the past ones by day (Enter resumes). */
export function SessionsDialog({ repo, dir, worktrees, tabs, agents, onOpen, onResume, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "repo" | "branch">("all");
  const [past, setPast] = useState<Record<string, PastSession[]>>({});
  const [sel, setSel] = useState(0);
  const [detail, setDetail] = useState(false);
  const [digests, setDigests] = useState<Record<string, Digest | null>>({});
  const listRef = useRef<HTMLDivElement>(null);

  const folders: Folder[] = Object.entries(worktrees).flatMap(([r, ws]) =>
    ws.filter((w) => !w.prunable).map((w) => ({ repo: r, path: w.path, branch: w.branch })),
  );
  const claudeTabs = tabs.filter((t) => isClaudeCommand(t.command));
  // An exited tab still owns its session: it is listed as open, not again among the past ones.
  const openIds = claudeTabs.flatMap((t) => {
    const id = agents[t.id]?.sessionId ?? t.sessionId;
    return id ? [id] : [];
  });
  const key = `${folders.map((f) => f.path).join("\n")}|${openIds.join(",")}`;
  useEffect(() => {
    let live = true;
    // Each folder shows as soon as it is read, so many worktrees do not hold the whole list back.
    for (const f of folders)
      invoke<PastSession[]>("past_sessions_in", { cwd: f.path, open: openIds }).then(
        (l) => live && setPast((p) => ({ ...p, [f.path]: l })),
        // One folder failing still lists the others; the toast says which one is missing.
        (e) => {
          toast.warning(tr("Không đọc được sessions của {dir}: {error}", { dir: basename(f.path), error: String(e) }));
          if (live) setPast((p) => ({ ...p, [f.path]: [] }));
        },
      );
    return () => {
      live = false;
    };
  }, [key]);

  const folderOf = (path: string | null) => folders.find((f) => f.path === path);
  const open: Row[] = claudeTabs.flatMap((t) => {
    const f = folderOf(tabDir(t)) ?? (t.repo ? { repo: t.repo, path: tabDir(t)!, branch: null } : null);
    const sessionId = agents[t.id]?.sessionId ?? t.sessionId ?? null;
    return f ? [{ ...f, key: `tab:${t.id}`, title: t.topic ?? t.title, sessionId, modified: null, tab: t, past: null }] : [];
  });
  const old: Row[] = folders
    .flatMap((f) =>
      (past[f.path] ?? []).map((s) => ({
        ...f,
        key: `${f.path}:${s.sessionId}`,
        title: s.title,
        sessionId: s.sessionId,
        modified: s.modified,
        tab: null,
        past: s,
      })),
    )
    .sort((a, b) => b.modified! - a.modified!);
  const q = query.trim().toLowerCase();
  const rows = [...open, ...old].filter(
    (r) =>
      (scope === "all" || r.repo === repo) &&
      (scope !== "branch" || r.path === (dir ?? repo)) &&
      (!q || [r.title, r.path, r.branch ?? "", basename(r.repo)].some((x) => x.toLowerCase().includes(q))),
  );
  const at = Math.min(sel, Math.max(rows.length - 1, 0));
  const row = rows[at] as Row | undefined;

  useEffect(() => setSel(0), [query, scope]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const sid = row?.sessionId;
  useEffect(() => {
    if (!sid || sid in digests) return;
    invoke<Digest | null>("session_digest", { sessionId: sid }).then(
      (d) => setDigests((m) => ({ ...m, [sid]: d })),
      () => setDigests((m) => ({ ...m, [sid]: null })),
    );
  }, [sid]);

  function choose(r: Row | undefined) {
    if (!r) return;
    if (r.tab) onOpen(r.tab);
    else onResume(r.repo, r.path, r.past!);
    onClose();
  }
  async function trash(r: Row) {
    const s = r.past!;
    const ok = await confirmDialog(tr('Xóa session "{name}"? Transcript được chuyển vào Thùng rác.', { name: s.title }), {
      title: tr("Xóa session"),
      kind: "warning",
      okLabel: tr("Xóa"),
      cancelLabel: tr("Hủy"),
    });
    if (!ok) return;
    try {
      await invoke("session_trash", { cwd: r.path, sessionId: s.sessionId });
      setPast((p) => ({ ...p, [r.path]: (p[r.path] ?? []).filter((x) => x.sessionId !== s.sessionId) }));
      toast.success(tr('Đã chuyển session "{name}" vào Thùng rác.', { name: s.title }));
    } catch (e) {
      toast.error(String(e));
    }
  }
  const narrow = () => window.matchMedia("(max-width: 639px)").matches;
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setSel(Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      if (narrow() && !detail) setDetail(true);
      else choose(row);
    }
  }

  // Where the conversation stopped: the last prompt, the tools after it, and the last answer.
  const d = sid ? digests[sid] : undefined;
  const lastAsk = d ? d.messages.map((m) => m.role).lastIndexOf("user") : -1;
  const after = d ? d.messages.slice(lastAsk + 1) : [];
  const tools = after.filter((m) => m.role === "tool");
  const reply = after.filter((m) => m.role === "agent").at(-1)?.text;

  const scopes = [
    ["all", tr("Mọi thư mục")],
    ["repo", tr("Repo này")],
    ["branch", tr("Nhánh này")],
  ] as const;
  let day = "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        onKeyDown={onKeyDown}
        // On a narrow window Esc leaves the detail first.
        onEscapeKeyDown={(e) => detail && (e.preventDefault(), setDetail(false))}
        className="flex h-[min(560px,calc(100vh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[880px]"
        aria-describedby={undefined}
      >
        <div className="flex h-12 shrink-0 items-center px-4 pr-12">
          <DialogTitle className="text-base font-semibold">{tr("Mở lại session")}</DialogTitle>
          <DialogDescription className="sr-only">{tr("Chọn một session rồi nhấn Enter.")}</DialogDescription>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] max-sm:grid-cols-1">
          <div className={cn("flex min-h-0 flex-col pr-2 pl-4", detail && "max-sm:hidden")}>
            <label className="flex h-9 items-center gap-2 rounded-lg border border-primary bg-background px-2.5 text-muted-foreground">
              <Search className="size-3.5 shrink-0" />
              <input
                autoFocus
                aria-label={tr("Tìm session")}
                aria-controls="sessions-list"
                aria-activedescendant={row ? `session-${at}` : undefined}
                placeholder={tr("Tìm theo tên, thư mục, nhánh")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>
            <div role="group" aria-label={tr("Phạm vi")} className="my-2 inline-flex w-fit flex-wrap gap-0.5 rounded-lg border bg-background p-0.5">
              {scopes.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scope === id}
                  onClick={() => setScope(id)}
                  className={cn("rounded-md px-2.5 py-0.5 text-xs text-muted-foreground", scope === id && "bg-muted text-foreground")}
                >
                  {label}
                </button>
              ))}
            </div>
            <div ref={listRef} id="sessions-list" role="listbox" aria-label={tr("Sessions")} className="min-h-0 flex-1 overflow-y-auto pb-2">
              {rows.length === 0 && (
                <p className="grid h-full place-items-center px-4 text-center text-sm text-muted-foreground">
                  {q
                    ? tr("Không có session khớp “{q}”.", { q: query.trim() })
                    : folders.some((f) => !(f.path in past))
                      ? tr("Đang tải…")
                      : tr("Chưa có session Claude nào.")}
                </p>
              )}
              {rows.map((r, i) => {
                const group = r.tab ? tr("Đang mở") : dayLabel(r.modified!);
                const head = group !== day ? ((day = group), true) : false;
                return (
                  <div key={r.key}>
                    {head && <div className="sticky top-0 z-10 bg-popover px-2 pt-2 pb-1 text-[11.5px] text-muted-foreground">{group}</div>}
                    <div
                      id={`session-${i}`}
                      data-i={i}
                      role="option"
                      aria-selected={i === at}
                      onClick={() => (setSel(i), narrow() && setDetail(true))}
                      onDoubleClick={() => choose(r)}
                      className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/50", i === at && "bg-muted")}
                    >
                      <span className="min-w-0 truncate text-[13px]">{r.title}</span>
                      {r.branch && (
                        <span className="flex min-w-0 items-center gap-0.5 font-mono text-[11.5px] text-muted-foreground max-sm:hidden">
                          <GitBranch className="size-3 shrink-0" />
                          <span className="truncate">{r.branch}</span>
                        </span>
                      )}
                      <span className="flex-1" />
                      {r.tab && (
                        <span className="flex shrink-0 items-center gap-1 rounded-[5px] border border-state-busy/40 px-1.5 text-[11px] text-state-busy">
                          <span className="size-1.5 rounded-full bg-state-busy" />
                          {tr("đang mở")}
                        </span>
                      )}
                      <span className="shrink-0 rounded-[5px] border px-1.5 text-[11px] text-muted-foreground">{basename(r.repo)}</span>
                      <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{r.modified ? time(r.modified) : ""}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <section
            aria-label={tr("Chi tiết session")}
            aria-live="polite"
            className={cn("min-h-0 overflow-y-auto border-l px-4 pb-3", !detail && "max-sm:hidden", "max-sm:border-l-0")}
          >
            {row && (
              <>
                <button type="button" onClick={() => setDetail(false)} className="mb-2 hidden items-center gap-1 text-xs text-muted-foreground max-sm:flex">
                  <ChevronLeft className="size-3.5" />
                  {tr("Danh sách")}
                </button>
                <div className="flex items-start gap-2">
                  <h3 className="min-w-0 flex-1 text-[15px] font-semibold break-words">{row.title}</h3>
                  {row.past && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="hover:text-destructive"
                      aria-label={tr("Xóa session {name}", { name: row.title })}
                      title={tr("Xóa session")}
                      onClick={() => void trash(row)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12.5px]">
                  <dt className="text-muted-foreground">{tr("Thư mục")}</dt>
                  <dd className="font-mono text-xs break-all">{row.path}</dd>
                  <dt className="text-muted-foreground">{tr("Nhánh")}</dt>
                  <dd className="font-mono text-xs">{row.branch ?? "—"}</dd>
                  <dt className="text-muted-foreground">{tr("Hoạt động")}</dt>
                  <dd>
                    {ago(row.modified ?? d?.lastActivity ?? null)}
                    {row.tab && <span className="text-state-busy"> · {tr("đang mở trong tab")}</span>}
                  </dd>
                </dl>
                {d && lastAsk >= 0 && (
                  <>
                    <div className="mt-4 text-xs text-muted-foreground">{tr("Bạn dừng ở đây")}</div>
                    <div className="my-2 ml-auto w-fit max-w-[85%] rounded-xl bg-muted px-2.5 py-1.5 text-[13px] break-words whitespace-pre-line">
                      {d.messages[lastAsk].text.slice(0, 400)}
                    </div>
                    {tools.length > 0 && (
                      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <SquareTerminal className="size-3.5 shrink-0" />
                        <span className="truncate">
                          {tr("{n} lần gọi công cụ", { n: tools.length })} · {tools.at(-1)!.text}
                        </span>
                      </div>
                    )}
                    {reply && <p className="mt-1.5 line-clamp-6 text-[13px] break-words whitespace-pre-line">{reply}</p>}
                  </>
                )}
              </>
            )}
          </section>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5 max-sm:hidden">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {tr("chọn")}
          </span>
          <span className="flex-1" />
          <Kbd>Esc</Kbd>
          {tr("đóng")}
          <Kbd>↵</Kbd>
          {row?.tab ? tr("tới tab") : tr("mở lại")}
        </div>
      </DialogContent>
    </Dialog>
  );
}
