import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUp, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { joinArgs, splitArgs } from "@/lib/args";
import { tr } from "@/lib/i18n";
import { OFFICE_MODE_KEY } from "@/lib/officeMode";
import type { LoadedConfig } from "@/types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The config as last loaded. The form starts from it each time it opens. */
  config: LoadedConfig;
  onSaved: (config: LoadedConfig) => void;
};

type Row = { name: string; text: string };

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

/** Edits config.json through a form. Saving writes the file and applies it without a restart. Keys the form does not show stay as they are. */
export function SettingsDialog({ open, onOpenChange, config, onSaved }: Props) {
  // A preset's command is edited as one line; an empty line opens the default shell.
  const [presets, setPresets] = useState<Row[]>(config.presets.map((p) => ({ name: p.name, text: joinArgs(p.command) })));
  const [snippets, setSnippets] = useState<Row[]>(config.snippets.map((s) => ({ name: s.name, text: s.text })));
  const [worktreeRoot, setWorktreeRoot] = useState(config.worktreeRoot ?? "");
  const [postCreate, setPostCreate] = useState(config.worktreePostCreate);
  const [compare, setCompare] = useState(config.compareCommand);
  const [maxBusy, setMaxBusy] = useState(String(config.maxBusyAgents));
  const [fullscreen, setFullscreen] = useState(config.claudeFullscreen);
  // Office time slider: a per-machine view preference, kept in localStorage like the theme.
  const [officeTime, setOfficeTime] = useState(() => localStorage.getItem(OFFICE_MODE_KEY) !== "3d");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = problem(presets, snippets, maxBusy);

  async function save() {
    if (invalid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await invoke<LoadedConfig>("save_config", {
        patch: {
          presets: presets.map((p) => ({ name: p.name.trim(), command: splitArgs(p.text) })),
          snippets: snippets.map((s) => ({ name: s.name.trim(), text: s.text })),
          worktreeRoot: worktreeRoot.trim() || null,
          worktreePostCreate: postCreate.trim(),
          compareCommand: compare.trim(),
          maxBusyAgents: Number(maxBusy.trim()),
          claudeFullscreen: fullscreen,
        },
      });
      localStorage.setItem(OFFICE_MODE_KEY, officeTime ? "4d" : "3d");
      onSaved(saved);
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const rows = (list: Row[], set: (next: Row[]) => void, kind: "preset" | "snippet") =>
    list.map((row, i) => {
      const patch = (p: Partial<Row>) => set(list.map((r, j) => (j === i ? { ...r, ...p } : r)));
      const n = i + 1;
      return (
        <div key={i} className="flex items-start gap-2">
          <Input aria-label={tr("Tên {kind} {n}", { kind, n })} className="w-36 shrink-0" value={row.name} onChange={(e) => patch({ name: e.target.value })} placeholder={kind === "preset" ? "Claude" : "Review"} />
          {kind === "preset" ? (
            <Input aria-label={tr("Lệnh preset {n}", { n })} className="font-mono" value={row.text} onChange={(e) => patch({ text: e.target.value })} placeholder={tr("trống = shell mặc định")} />
          ) : (
            <Textarea aria-label={tr("Nội dung prompt {n}", { n })} rows={2} value={row.text} onChange={(e) => patch({ text: e.target.value })} />
          )}
          <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Đưa {kind} {n} lên", { kind, n })} disabled={i === 0} onClick={() => set(up(list, i))}>
            <ArrowUp />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Xóa {kind} {n}", { kind, n })} onClick={() => set(list.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      );
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tr("Cài đặt")}</DialogTitle>
          <DialogDescription>{tr("Lưu vào ~/.iketerm/config.json và áp dụng ngay. Ngôn ngữ và chủ đề ở mục Giao diện.")}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <FieldGroup>
            <FieldSet>
              <FieldLegend>Worktree</FieldLegend>
              <Field>
                <FieldLabel htmlFor="set-root">{tr("Thư mục chứa worktree")}</FieldLabel>
                <Input id="set-root" value={worktreeRoot} onChange={(e) => setWorktreeRoot(e.target.value)} placeholder="~/.iketerm/worktrees" />
              </Field>
              <Field>
                <FieldLabel htmlFor="set-post">{tr("Lệnh chạy sau khi tạo worktree")}</FieldLabel>
                <Input id="set-post" className="font-mono" value={postCreate} onChange={(e) => setPostCreate(e.target.value)} placeholder="npm install" />
              </Field>
              <Field>
                <FieldLabel htmlFor="set-compare">{tr("Lệnh của bảng so sánh")}</FieldLabel>
                <Input id="set-compare" className="font-mono" value={compare} onChange={(e) => setCompare(e.target.value)} placeholder="npm test" />
              </Field>
            </FieldSet>
            <FieldSet>
              <FieldLegend>Agent</FieldLegend>
              <Field>
                <FieldLabel htmlFor="set-max">{tr("Cảnh báo khi số agent chạy cùng lúc vượt")}</FieldLabel>
                <Input id="set-max" inputMode="numeric" className="w-24" value={maxBusy} onChange={(e) => setMaxBusy(e.target.value)} />
              </Field>
              <Field orientation="horizontal">
                <input id="set-full" type="checkbox" className="size-4 accent-primary" checked={fullscreen} onChange={(e) => setFullscreen(e.target.checked)} />
                <FieldLabel htmlFor="set-full">{tr("Chạy tab claude ở chế độ fullscreen (áp dụng cho tab mới)")}</FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <input id="set-office-time" type="checkbox" className="size-4 accent-primary" checked={officeTime} onChange={(e) => setOfficeTime(e.target.checked)} />
                <FieldLabel htmlFor="set-office-time">{tr("Office: thanh thời gian xem lại 30 phút (4D)")}</FieldLabel>
              </Field>
            </FieldSet>
            <FieldSet>
              <FieldLegend>Preset</FieldLegend>
              <FieldDescription>{tr("Loại tab trong menu +. Dấu nháy giữ khoảng trắng trong một tham số.")}</FieldDescription>
              {rows(presets, setPresets, "preset")}
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setPresets([...presets, { name: "", text: "" }])}>
                <Plus data-icon="inline-start" />
                {tr("Thêm preset")}
              </Button>
            </FieldSet>
            <FieldSet>
              <FieldLegend>{tr("Prompt đã lưu")}</FieldLegend>
              {rows(snippets, setSnippets, "snippet")}
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setSnippets([...snippets, { name: "", text: "" }])}>
                <Plus data-icon="inline-start" />
                {tr("Thêm prompt")}
              </Button>
            </FieldSet>
            {(error || invalid) && (
              <Alert variant={error ? "destructive" : "default"}>
                <AlertDescription className="whitespace-pre-wrap">{error ?? invalid}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={busy || invalid !== null}>
              {busy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
              {tr("Lưu")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
