import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask as confirmDialog, open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  FolderGit2,
  FolderOpen,
  LoaderCircle,
  MessageSquareText,
  Palette,
  Plus,
  TerminalSquare,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { joinArgs, splitArgs } from "@/lib/args";
import { LANGS, setLang, tr, useLang } from "@/lib/i18n";
import { applyDockIcon } from "@/lib/logo";
import { OFFICE_MODE_KEY } from "@/lib/officeMode";
import { terminals } from "@/lib/terminals";
import { THEMES, applyTheme, currentThemeId } from "@/lib/themes";
import { cn } from "@/lib/utils";
import type { LoadedConfig, RepoScripts } from "@/types";

type Props = {
  /** The config as last loaded. The form starts from it each time the page opens. */
  config: LoadedConfig;
  /** The repo selected in the sidebar, whose guessed commands are shown. */
  repo: string | null;
  onSaved: (config: LoadedConfig) => void;
  onClose: () => void;
};

type Row = { name: string; text: string };
type Section = "appearance" | "agent" | "worktree" | "presets" | "snippets";

const SECTIONS: { id: Section; label: string; icon: LucideIcon; description: string }[] = [
  { id: "appearance", label: "Giao diện", icon: Palette, description: "Chọn ngôn ngữ và bảng màu. Áp dụng ngay và được nhớ cho lần mở sau." },
  { id: "agent", label: "Agent", icon: Bot, description: "Cách ikeTerm chạy và theo dõi tab Claude Code." },
  { id: "worktree", label: "Worktree", icon: FolderGit2, description: "Nơi tạo worktree mới và lệnh chạy cho nó." },
  { id: "presets", label: "Preset", icon: TerminalSquare, description: "Loại tab trong menu +. Dấu nháy giữ khoảng trắng trong một tham số." },
  { id: "snippets", label: "Prompt đã lưu", icon: MessageSquareText, description: "Prompt mở bằng Cmd+Shift+P, dán vào tab đang chọn." },
];

/** Moves item `i` one place up. */
const up = <T,>(list: T[], i: number) => (i === 0 ? list : [...list.slice(0, i - 1), list[i], list[i - 1], ...list.slice(i + 1)]);

/** Why the form cannot be saved, or null. */
function problem(presets: Row[], snippets: Row[], maxBusy: string): string | null {
  if (presets.length === 0) return tr("Cần ít nhất một preset.");
  const names = presets.map((p) => p.name.trim());
  if (names.some((n) => n === "")) return tr("Mỗi preset cần một tên.");
  if (new Set(names).size !== names.length) return tr("Tên preset không được trùng.");
  if (snippets.some((s) => s.name.trim() === "" || s.text.trim() === "")) return tr("Mỗi prompt đã lưu cần tên và nội dung.");
  if (!/^\d+$/.test(maxBusy.trim())) return tr("Ngưỡng agent phải là số nguyên không âm.");
  return null;
}

/** The form's values, from a loaded config. */
function initial(config: LoadedConfig) {
  return {
    // A preset's command is edited as one line; an empty line opens the default shell.
    presets: config.presets.map((p) => ({ name: p.name, text: joinArgs(p.command) })),
    snippets: config.snippets.map((s) => ({ name: s.name, text: s.text })),
    worktreeRoot: config.worktreeRoot ?? "",
    postCreate: config.worktreePostCreate,
    compare: config.compareCommand,
    maxBusy: String(config.maxBusyAgents),
    fullscreen: config.claudeFullscreen,
    // Office time slider: a per-machine view preference, kept in localStorage like the theme.
    officeTime: localStorage.getItem(OFFICE_MODE_KEY) !== "3d",
  };
}

/**
 * Settings as a page over the whole window, with a list of sections on the left. Appearance applies at once.
 * The other sections edit config.json; a save bar shows while there are unsaved changes. Keys the form does not show stay as they are.
 */
export function SettingsPage({ config, repo, onSaved, onClose }: Props) {
  const [section, setSection] = useState<Section>("appearance");
  // What an empty command falls back to, shown for the current repo.
  const [scripts, setScripts] = useState<RepoScripts | null>(null);
  useEffect(() => {
    if (repo) void invoke<RepoScripts>("repo_scripts", { path: repo }).then(setScripts, () => setScripts(null));
  }, [repo]);
  const guessNote = (command: string | null | undefined) =>
    [tr("Để trống để tự nhận theo repo."), repo && tr("Repo {name}: {command}", { name: basename(repo), command: command ?? tr("chưa nhận ra lệnh") })]
      .filter(Boolean)
      .join(" ");

  // Esc leaves the page, unless an open menu or dialog took it first.
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        void leaveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function browse() {
    const picked = await open({ directory: true, multiple: false, defaultPath: form.worktreeRoot || undefined }).catch(() => null);
    if (typeof picked === "string") set({ worktreeRoot: picked });
  }
  const [saved, setSaved] = useState(() => initial(config));
  const [form, setForm] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const invalid = problem(form.presets, form.snippets, form.maxBusy);
  const current = SECTIONS.find((s) => s.id === section)!;

  async function save() {
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<LoadedConfig>("save_config", {
        patch: {
          presets: form.presets.map((p) => ({ name: p.name.trim(), command: splitArgs(p.text) })),
          snippets: form.snippets.map((s) => ({ name: s.name.trim(), text: s.text })),
          worktreeRoot: form.worktreeRoot.trim() || null,
          worktreePostCreate: form.postCreate.trim(),
          compareCommand: form.compare.trim(),
          maxBusyAgents: Number(form.maxBusy.trim()),
          claudeFullscreen: form.fullscreen,
        },
      });
      localStorage.setItem(OFFICE_MODE_KEY, form.officeTime ? "4d" : "3d");
      onSaved(next);
      const fresh = initial(next);
      setSaved(fresh);
      setForm(fresh);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (busy) return;
    if (dirty && !(await confirmDialog(tr("Bỏ các thay đổi chưa lưu?"), { title: tr("Cài đặt"), kind: "warning" }))) return;
    onClose();
  }

  const rows = (list: Row[], update: (next: Row[]) => void, kind: "preset" | "snippet") =>
    list.map((row, i) => {
      const patch = (p: Partial<Row>) => update(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
      const n = i + 1;
      return (
        <div key={i} className="flex items-start gap-2">
          <Input
            aria-label={tr("Tên {kind} {n}", { kind, n })}
            className="w-40 shrink-0"
            value={row.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder={kind === "preset" ? "Claude" : "Review"}
          />
          {kind === "preset" ? (
            <Input
              aria-label={tr("Lệnh preset {n}", { n })}
              className="font-mono"
              value={row.text}
              onChange={(e) => patch({ text: e.target.value })}
              placeholder={tr("trống = shell mặc định")}
            />
          ) : (
            <Textarea aria-label={tr("Nội dung prompt {n}", { n })} rows={2} value={row.text} onChange={(e) => patch({ text: e.target.value })} />
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Đưa {kind} {n} lên", { kind, n })}
            disabled={i === 0}
            onClick={() => update(up(list, i))}
          >
            <ArrowUp />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Xóa {kind} {n}", { kind, n })}
            onClick={() => update(list.filter((_, j) => j !== i))}
          >
            <Trash2 />
          </Button>
        </div>
      );
    });

  const body: Record<Section, ReactNode> = {
    appearance: <Appearance />,
    agent: (
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="set-max">{tr("Cảnh báo khi số agent chạy cùng lúc vượt")}</FieldLabel>
          <Input id="set-max" inputMode="numeric" className="w-24" value={form.maxBusy} onChange={(e) => set({ maxBusy: e.target.value })} />
        </Field>
        <Field orientation="horizontal">
          <input
            id="set-full"
            type="checkbox"
            className="size-4 accent-primary"
            checked={form.fullscreen}
            onChange={(e) => set({ fullscreen: e.target.checked })}
          />
          <FieldLabel htmlFor="set-full">{tr("Chạy tab claude ở chế độ fullscreen (áp dụng cho tab mới)")}</FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <input
            id="set-office-time"
            type="checkbox"
            className="size-4 accent-primary"
            checked={form.officeTime}
            onChange={(e) => set({ officeTime: e.target.checked })}
          />
          <FieldLabel htmlFor="set-office-time">{tr("Office: thanh thời gian xem lại 30 phút (4D)")}</FieldLabel>
        </Field>
      </FieldGroup>
    ),
    worktree: (
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="set-root">{tr("Thư mục workspace")}</FieldLabel>
          {/* Picked with the system folder dialog, not typed. Empty is the default folder. */}
          <div className="flex gap-2">
            <Input id="set-root" readOnly className="font-mono" value={form.worktreeRoot} placeholder="~/iketerm/workspaces" />
            <Button type="button" variant="outline" onClick={() => void browse()}>
              <FolderOpen data-icon="inline-start" />
              {tr("Chọn thư mục…")}
            </Button>
            {form.worktreeRoot && (
              <Button type="button" variant="ghost" onClick={() => set({ worktreeRoot: "" })}>
                {tr("Mặc định")}
              </Button>
            )}
          </div>
          <FieldDescription>{tr("Mỗi repo một thư mục con: <thư mục>/<repo>/<task>. Worktree đã tạo vẫn ở chỗ cũ.")}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="set-post">{tr("Lệnh chạy sau khi tạo worktree")}</FieldLabel>
          <Input
            id="set-post"
            className="font-mono"
            value={form.postCreate}
            onChange={(e) => set({ postCreate: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
          <FieldDescription>{guessNote(scripts?.install)}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="set-compare">{tr("Lệnh của bảng so sánh")}</FieldLabel>
          <Input
            id="set-compare"
            className="font-mono"
            value={form.compare}
            onChange={(e) => set({ compare: e.target.value })}
            placeholder={tr("Tự nhận theo repo")}
          />
          <FieldDescription>{guessNote(scripts?.test)}</FieldDescription>
        </Field>
      </FieldGroup>
    ),
    presets: (
      <div className="flex flex-col gap-3">
        {rows(form.presets, (presets) => set({ presets }), "preset")}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => set({ presets: [...form.presets, { name: "", text: "" }] })}>
          <Plus data-icon="inline-start" />
          {tr("Thêm preset")}
        </Button>
      </div>
    ),
    snippets: (
      <div className="flex flex-col gap-3">
        {rows(form.snippets, (snippets) => set({ snippets }), "snippet")}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => set({ snippets: [...form.snippets, { name: "", text: "" }] })}>
          <Plus data-icon="inline-start" />
          {tr("Thêm prompt")}
        </Button>
      </div>
    ),
  };

  return (
    <section aria-label={tr("Cài đặt")} className="fixed inset-0 z-40 flex flex-col bg-background text-foreground">
      {/* Top strip: same height as the app's, holds the macOS window buttons and drags the window. */}
      <div
        data-tauri-drag-region
        className={cn("flex h-12 shrink-0 items-center gap-3 border-b bg-sidebar pr-4", navigator.platform.startsWith("Mac") ? "pl-20" : "pl-4")}
      >
        <Button variant="ghost" size="sm" onClick={() => void leave()} autoFocus>
          <ArrowLeft data-icon="inline-start" />
          {tr("Quay lại")}
        </Button>
        <span data-tauri-drag-region className="text-sm font-semibold">
          {tr("Cài đặt")}
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={tr("Mục cài đặt")} className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r bg-sidebar p-3">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={s.id === section ? "page" : undefined}
              onClick={() => setSection(s.id)}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                s.id === section && "bg-sidebar-accent text-foreground",
              )}
            >
              <s.icon className="size-4 shrink-0" />
              {tr(s.label)}
            </button>
          ))}
        </nav>
        <form
          className="flex min-w-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
              <header className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">{tr(current.label)}</h2>
                <FieldDescription>{tr(current.description)}</FieldDescription>
              </header>
              {body[section]}
              {section !== "appearance" && <p className="text-xs text-muted-foreground">{tr("Lưu vào ~/.iketerm/config.json và áp dụng ngay.")}</p>}
            </div>
          </div>
          {(dirty || error) && (
            <div className="flex shrink-0 items-center gap-3 border-t bg-sidebar px-8 py-3">
              {error || invalid ? (
                <Alert variant={error ? "destructive" : "default"} className="min-w-0 flex-1 py-2">
                  <AlertDescription className="whitespace-pre-wrap">{error ?? invalid}</AlertDescription>
                </Alert>
              ) : (
                <span className="flex-1 text-sm text-muted-foreground">{tr("Có thay đổi chưa lưu")}</span>
              )}
              <Button type="button" variant="ghost" disabled={busy || !dirty} onClick={() => (setForm(saved), setError(null))}>
                {tr("Bỏ thay đổi")}
              </Button>
              <Button type="submit" disabled={busy || invalid !== null || !dirty}>
                {busy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                {tr("Lưu")}
              </Button>
            </div>
          )}
        </form>
      </div>
    </section>
  );
}

/** Language and color theme. A choice applies at once, to the app and to every terminal, and is kept across restarts. */
function Appearance() {
  const [current, setCurrent] = useState(currentThemeId);
  const lang = useLang();
  return (
    <div className="flex flex-col gap-6">
      <div role="radiogroup" aria-label={tr("Ngôn ngữ")} className="flex gap-2">
        {LANGS.map((l) => (
          <Button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={l.id === lang}
            variant={l.id === lang ? "secondary" : "outline"}
            size="sm"
            onClick={() => setLang(l.id)}
          >
            {l.label}
          </Button>
        ))}
      </div>
      <div role="radiogroup" aria-label={tr("Chủ đề")} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {THEMES.map((t) => {
          const p = t.palette;
          const on = t.id === current;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${t.name}. ${tr(t.tagline)}`}
              onClick={() => {
                setCurrent(t.id);
                applyTheme(t.id, terminals.values());
                applyDockIcon(t.id);
              }}
              className={cn(
                "flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                on && "border-primary bg-muted",
              )}
            >
              {/* A miniature of the app: sidebar, a focused pane, a plain pane, and the status colors. */}
              <span className="flex h-16 overflow-hidden rounded-lg border" style={{ background: p.bg, borderColor: p.line }}>
                <span className="w-1/4" style={{ background: p.side, borderRight: `1px solid ${p.line}` }} />
                <span className="flex flex-1 gap-1.5 p-1.5">
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.acc }} />
                  <span className="flex-1 rounded-md border" style={{ background: p.panel, borderColor: p.line }} />
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-sm font-medium">{t.name}</span>
                {on && <Check className="size-4 text-primary" />}
                <span className="ml-auto flex gap-1">
                  {[p.acc, p.wait, p.busy, p.shell, p.err].map((c, i) => (
                    <i key={i} className="size-2.5 rounded-full" style={{ background: c }} />
                  ))}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">{tr(t.tagline)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
