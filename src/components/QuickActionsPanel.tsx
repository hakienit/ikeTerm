import { Card } from "@/components/ui/card";
import { useEffect, useState } from "react";
import { Pencil, Plus, Square, Trash2, X, Zap } from "lucide-react";
import { StatusPill, elapsed, useNow } from "@/components/AgentStatus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { ICONS, STARTER, VARS, actionsFor, fill, modeOf, move } from "@/lib/quickActions";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import { needsYou, type AgentInfo, type Snippet, type Tab } from "@/types";

const isMac = navigator.platform.startsWith("Mac");
/** ⌘⇧1–9 on macOS; elsewhere Ctrl+Shift+1–9 already picks a tab, so Alt joins in. */
export const quickKey = (n: number) => (isMac ? `⌘⇧${n}` : `Ctrl+Shift+Alt+${n}`);

/** Claude Code's own commands, always there and not editable. */
const COMMANDS: Snippet[] = [
  { name: "/compact", text: "/compact", mode: "send", icon: "⇲" },
  { name: "/clear", text: "/clear", mode: "type", icon: "⌫" },
  { name: "/cost", text: "/cost", mode: "send", icon: "$" },
];

export type QuickRun = { at: number; name: string; tab: string };

type Props = {
  /** The active tab: the one every action goes to. */
  tab: Tab | undefined;
  agent: AgentInfo | undefined;
  branch: string | null;
  snippets: Snippet[];
  recent: QuickRun[];
  /** Saves the whole list to config.json. */
  onSave: (snippets: Snippet[]) => Promise<void>;
  /** Sends or types the action into the active tab. */
  onRun: (s: Snippet) => void;
  /** Writes keys to the active tab: the permission prompt's answers. */
  onKey: (data: string) => void;
  onStop: () => void;
  onClose: () => void;
  /** Workflows of the active tab's repo that ikeTerm may start (none for a repo that orchestrates itself). */
  workflows?: { name: string; description: string }[];
  /** Opens the run dialog on the active tab with this workflow picked. */
  onRunWorkflow?: (workflow: string) => void;
  /** Opens the "turn this work into a skill" dialog on the active tab. */
  onSkill?: () => void;
};

/**
 * Quick actions for the active tab: saved prompts that send (queued while the agent works) or type into its input, every
 * repo's first, then this repo's own, then Claude Code's commands and the last ones run. Add, edit, delete and drag to
 * reorder; the list is config.json's `snippets`.
 */
export function QuickActionsPanel(p: Props) {
  const { width, handle } = usePanelWidth("iketerm.quickWidth", "right", 340, 280, 560);
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<{ index: number; draft: Snippet } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const claude = !!p.tab && p.tab.command.length > 0 && !p.tab.exited;
  const repo = p.tab?.repo ?? null;
  const groups = actionsFor(p.snippets, repo);
  const vars = { branch: p.branch, repo, tab: p.tab?.title ?? "" };
  const busy = !!p.agent && p.agent.status !== "idle";
  const save = (next: Snippet[]) => void p.onSave(next);
  const open = (index: number, draft: Snippet) => setForm({ index, draft: { mode: "send", icon: "⚡", ...draft } });

  const tile = (s: Snippet, n: number | null, command = false) => {
    const index = p.snippets.indexOf(s);
    const hint = modeOf(s) === "type" ? tr("✎ gõ vào ô nhập") : busy ? tr("↵ xếp hàng") : tr("↵ gửi ngay");
    const sorting = editing && !command;
    // The run button and the edit/delete buttons are siblings in a wrapper: a button cannot hold buttons.
    return (
      <div
        key={`${command ? "cmd" : index}-${s.name}`}
        draggable={sorting}
        onDragStart={() => setDrag(index)}
        onDragOver={(e) => sorting && e.preventDefault()}
        onDrop={() => {
          if (drag !== null) save(move(p.snippets, drag, index));
          setDrag(null);
        }}
        className={cn("relative min-w-0", sorting && "cursor-grab")}
      >
        <Button
          type="button"
          variant="row"
          size="row"
          disabled={!claude || sorting}
          aria-label={s.name}
          title={fill(s.text, vars)}
          onClick={() => p.onRun(s)}
          className={cn(
            "grid grid-cols-[22px_1fr] gap-x-2",
            claude && !sorting ? "transition-transform hover:-translate-y-px hover:border-primary/55" : !sorting && "opacity-60",
            sorting && "pointer-events-none border-dashed",
          )}
        >
          <span
            className={cn(
              "row-span-2 grid size-[22px] place-items-center rounded-md text-(length:--text-compact)",
              command ? "bg-state-shell/18" : "bg-primary/16",
            )}
          >
            {s.icon ?? "⚡"}
          </span>
          <span className="truncate pr-5 text-(length:--text-compact)">{s.name}</span>
          <span className="truncate pr-5 text-(length:--text-2xs) text-muted-foreground">{hint}</span>
          {n !== null && !editing && <kbd className="absolute top-1.5 right-2 font-mono text-(length:--text-2xs) text-muted-foreground">{quickKey(n)}</kbd>}
        </Button>
        {sorting && (
          <span className="absolute top-1 right-1 flex gap-0.5">
            <Button variant="ghost" size="icon-xs" aria-label={tr("Sửa {name}", { name: s.name })} onClick={() => open(index, s)}>
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={tr("Xoá {name}", { name: s.name })}
              onClick={() => save(p.snippets.filter((_, i) => i !== index))}
            >
              <Trash2 />
            </Button>
          </span>
        )}
      </div>
    );
  };
  const section = (title: string, list: Snippet[], offset: number, scope: string | undefined) => (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h4 className="flex items-center gap-2 text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="font-normal tracking-normal">{list.length}</span>
        <Button variant="outline" size="icon-xs" aria-label={tr("Thêm vào {group}", { group: title })} onClick={() => open(-1, { name: "", text: "", scope })}>
          <Plus />
        </Button>
      </h4>
      <div className="grid grid-cols-2 gap-1.5">{list.map((s, i) => tile(s, offset + i + 1 <= 9 ? offset + i + 1 : null))}</div>
    </section>
  );

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Thao tác nhanh")}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel thao tác nhanh")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-2 border-b px-4">
        <Zap className="size-4 text-primary" />
        <span className="flex-1 text-sm font-semibold">{tr("Thao tác nhanh")}</span>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel thao tác nhanh")} onClick={p.onClose}>
          <X />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        <Card className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs">
          {p.tab ? (
            <>
              <span className="truncate font-medium">{p.tab.title}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{[repo && basename(repo), p.branch].filter(Boolean).join(" · ")}</span>
              {p.agent && claude && <StatusPill agent={p.agent} className="text-(length:--text-caption)" />}
            </>
          ) : (
            <span className="text-muted-foreground">{tr("Chưa chọn tab nào.")}</span>
          )}
        </Card>
        {!claude && p.tab && <p className="text-xs text-muted-foreground">{tr("Tab này không chạy Claude. Chọn một tab Claude để dùng thao tác nhanh.")}</p>}
        {claude && needsYou(p.agent) && /permission/i.test(p.agent?.waitingFor ?? "") && (
          <Card tone="warning" className="flex flex-col gap-1.5 rounded-lg px-2.5 py-2 text-xs">
            <span className="text-state-waiting">{p.agent?.waitingFor}</span>
            <span className="flex flex-wrap gap-1.5">
              <Button size="xs" onClick={() => p.onKey("1")}>
                {tr("Cho phép")}
              </Button>
              <Button size="xs" variant="outline" onClick={() => p.onKey("2")}>
                {tr("Luôn cho phép")}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => p.onKey("\x1b")}>
                {tr("Từ chối")}
              </Button>
            </span>
          </Card>
        )}
        {p.snippets.length === 0 && (
          <Card tone="dashed" className="flex flex-col items-start gap-2 rounded-lg p-3 text-xs text-muted-foreground">
            {tr("Chưa có thao tác nào. Thêm thao tác bạn dùng hằng ngày, hoặc bắt đầu từ bộ mẫu.")}
            <Button size="xs" variant="outline" onClick={() => save(STARTER)}>
              {tr("Dùng bộ mẫu")}
            </Button>
          </Card>
        )}
        {section(tr("Hằng ngày"), groups.daily, 0, undefined)}
        {repo && section(tr("Repo {name}", { name: basename(repo) }), groups.repo, groups.daily.length, repo)}
        {claude && p.workflows && p.workflows.length > 0 && (
          <section aria-label={tr("Quy trình của repo")} className="flex flex-col gap-1.5">
            <h4 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Quy trình của repo")}</h4>
            {p.workflows.map((w) => (
              <Card key={w.name} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-(length:--text-compact) font-semibold">{w.name}</span>
                  <span className="block truncate text-(length:--text-caption) text-muted-foreground">{w.description}</span>
                </span>
                <Button size="xs" variant="outline" aria-label={tr("Chạy quy trình {name}", { name: w.name })} onClick={() => p.onRunWorkflow?.(w.name)}>
                  {tr("Chạy…")}
                </Button>
              </Card>
            ))}
          </section>
        )}
        {claude && p.onSkill && (
          <section aria-label={tr("Skill")} className="flex flex-col gap-1.5">
            <h4 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Tab này")}</h4>
            <Button size="sm" variant="outline" className="h-auto justify-start gap-2 py-2" onClick={p.onSkill}>
              <span aria-hidden>✨</span>
              {tr("Biến việc này thành skill…")}
            </Button>
          </section>
        )}
        <section aria-label={tr("Lệnh Claude Code")} className="flex flex-col gap-1.5">
          <h4 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Lệnh Claude Code")}</h4>
          <div className="grid grid-cols-2 gap-1.5">
            {COMMANDS.map((s) => tile(s, null, true))}
            <Button variant="outline" size="sm" className="h-auto justify-start gap-2 py-2" disabled={!claude || !busy} onClick={p.onStop}>
              <Square />
              {tr("Dừng lượt (Esc)")}
            </Button>
          </div>
        </section>
        {p.recent.length > 0 && (
          <section aria-label={tr("Gần đây")} className="flex flex-col gap-1">
            <h4 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Gần đây")}</h4>
            {p.recent.slice(0, 5).map((r, i) => {
              const s = [...p.snippets, ...COMMANDS].find((x) => x.name === r.name);
              return (
                <Button
                  key={i}
                  type="button"
                  variant="ghost"
                  size="default"
                  disabled={!s || !claude}
                  onClick={() => s && p.onRun(s)}
                  className="grid h-auto w-full grid-cols-[3rem_1fr_auto] items-baseline justify-start gap-2 p-1.5 text-left text-xs font-normal"
                >
                  <time className="text-(length:--text-caption) text-muted-foreground tabular-nums">{elapsed(r.at, now) || tr("vừa xong")}</time>
                  <span className="truncate">{r.name}</span>
                  <span className="truncate text-(length:--text-caption) text-muted-foreground">{r.tab}</span>
                </Button>
              );
            })}
          </section>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2.5">
        <Button size="sm" onClick={() => open(-1, { name: "", text: "" })}>
          <Plus data-icon="inline-start" />
          {tr("Thêm thao tác")}
        </Button>
        <Button size="sm" variant={editing ? "secondary" : "outline"} aria-pressed={editing} onClick={() => setEditing((e) => !e)}>
          {editing ? tr("Xong") : tr("Sửa")}
        </Button>
      </div>
      {form && (
        <ActionForm
          draft={form.draft}
          isNew={form.index < 0}
          repo={repo}
          preview={(text) => fill(text, vars)}
          onCancel={() => setForm(null)}
          onSave={(s) => {
            save(form.index < 0 ? [...p.snippets, s] : p.snippets.map((x, i) => (i === form.index ? s : x)));
            setForm(null);
          }}
        />
      )}
    </aside>
  );
}

/** Add or edit one action: name, icon, prompt with variables, how it goes out, and where it shows. */
function ActionForm(props: {
  draft: Snippet;
  isNew: boolean;
  repo: string | null;
  preview: (text: string) => string;
  onCancel: () => void;
  onSave: (s: Snippet) => void;
}) {
  const [d, setD] = useState(props.draft);
  const { onCancel } = props;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onCancel]);
  const ok = d.name.trim() && d.text.trim();
  return (
    <form
      aria-label={props.isNew ? tr("Thêm thao tác") : tr("Sửa thao tác")}
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) props.onSave({ ...d, name: d.name.trim(), scope: d.scope || undefined });
      }}
      className="absolute inset-x-0 bottom-0 z-20 flex max-h-[88%] flex-col gap-3 overflow-y-auto border-t bg-sidebar p-4 shadow-[0_-12px_30px_rgba(0,0,0,.35)]"
    >
      <h4 className="text-sm font-semibold">{props.isNew ? tr("Thêm thao tác") : tr("Sửa thao tác")}</h4>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{tr("Tên")}</span>
        <Input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </label>
      <div className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{tr("Icon")}</span>
        <span className="flex flex-wrap gap-1">
          {ICONS.map((i) => (
            <Button
              key={i}
              type="button"
              variant="outline"
              size="xs"
              aria-pressed={d.icon === i}
              onClick={() => setD({ ...d, icon: i })}
              className="size-7 p-0"
            >
              {i}
            </Button>
          ))}
        </span>
      </div>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{tr("Prompt")}</span>
        <Textarea id="quick-text" value={d.text} onChange={(e) => setD({ ...d, text: e.target.value })} className="resize-y font-mono" />
      </label>
      <span className="flex flex-wrap gap-1">
        {VARS.map((v) => (
          <Button key={v} type="button" variant="outline" size="xs" onClick={() => setD({ ...d, text: d.text + v })} className="font-mono text-primary">
            {v}
          </Button>
        ))}
      </span>
      <div className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{tr("Cách gửi")}</span>
        <RadioGroup value={d.mode} onValueChange={(v) => setD({ ...d, mode: v as "send" | "type" })}>
          <RadioCard className="items-center gap-2 rounded-md px-2 py-1.5 text-xs">
            <RadioGroupItem value="send" />
            {tr("Gửi ngay (đang chạy thì xếp hàng)")}
          </RadioCard>
          <RadioCard className="items-center gap-2 rounded-md px-2 py-1.5 text-xs">
            <RadioGroupItem value="type" />
            {tr("Gõ vào ô nhập, tôi tự Enter")}
          </RadioCard>
        </RadioGroup>
      </div>
      {props.repo && (
        <div className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{tr("Dùng ở")}</span>
          {/* the scope holds the repo path; the radio shows only which of the two it is */}
          <RadioGroup value={d.scope ? "repo" : "all"} onValueChange={(v) => setD({ ...d, scope: v === "all" ? undefined : props.repo! })}>
            <RadioCard className="items-center gap-2 rounded-md px-2 py-1.5 text-xs">
              <RadioGroupItem value="all" />
              {tr("Mọi repo")}
            </RadioCard>
            <RadioCard className="items-center gap-2 rounded-md px-2 py-1.5 text-xs">
              <RadioGroupItem value="repo" />
              {tr("Chỉ repo {name}", { name: basename(props.repo) })}
            </RadioCard>
          </RadioGroup>
        </div>
      )}
      <div className="flex flex-col gap-1 text-xs">
        <span className="text-muted-foreground">{tr("Xem trước")}</span>
        <p className="rounded-md bg-terminal px-2 py-1.5 font-mono break-words whitespace-pre-wrap">{d.text ? props.preview(d.text) : "—"}</p>
      </div>
      <span className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={props.onCancel}>
          {tr("Huỷ")}
        </Button>
        <Button type="submit" size="sm" disabled={!ok}>
          {tr("Lưu")}
        </Button>
      </span>
    </form>
  );
}
