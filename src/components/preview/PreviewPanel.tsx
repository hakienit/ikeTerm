import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePanelWidth } from "@/lib/panelWidth";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/i18n";
import { FileView } from "@/components/preview/FileView";
import { TABS_KEY, baseName, load, pending, type Saved } from "@/components/preview/common";

/** Files named in terminals, shown beside them: Markdown, code, JSON, CSV, images, PDF, diffs, logs, HTML. */
export function PreviewPanel({ onClose }: { onClose: () => void }) {
  const { width, handle } = usePanelWidth("iketerm.previewWidth", "right", 560, 320, 1400);
  const [saved, setSaved] = useState(load);
  const active = saved.tabs.find((t) => t.id === saved.active) ?? saved.tabs[0] ?? null;
  const update = (fn: (s: Saved) => Saved) =>
    setSaved((s) => {
      const next = fn(s);
      if (next !== s) localStorage.setItem(TABS_KEY, JSON.stringify(next));
      return next;
    });

  // a file sent while the panel was closed, or now: its tab (a file already open moves to its new line)
  useEffect(() => {
    const take = () => {
      for (let f = pending.shift(); f; f = pending.shift()) {
        const { path, line } = f;
        update((s) => {
          const had = s.tabs.find((t) => t.path === path);
          if (had) return { tabs: s.tabs.map((t) => (t === had ? { ...t, line } : t)), active: had.id };
          const t = { id: Math.random().toString(36).slice(2, 10), path, line };
          return { tabs: [...s.tabs, t], active: t.id };
        });
      }
    };
    take();
    window.addEventListener("iketerm:preview", take);
    return () => window.removeEventListener("iketerm:preview", take);
  }, []);

  const close = (id: string) =>
    update((s) => {
      const i = s.tabs.findIndex((t) => t.id === id);
      const rest = s.tabs.filter((t) => t.id !== id);
      return { tabs: rest, active: s.active === id ? (rest[Math.min(i, rest.length - 1)]?.id ?? null) : s.active };
    });

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label="ikePreview"
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-background text-foreground"
      onKeyDown={(e) => {
        if (e.key === "Escape" && active && !(e.target instanceof HTMLInputElement)) close(active.id);
      }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng ikePreview")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-1 border-b bg-sidebar px-2">
        <div role="tablist" aria-label={tr("File đang xem")} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {saved.tabs.map((t) => (
            <div
              key={t.id}
              className={cn(
                "flex h-7 max-w-48 min-w-0 shrink-0 items-center rounded-md font-mono text-xs",
                t.id === active?.id ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted",
              )}
            >
              <Button
                type="button"
                variant="ghost"
                size="default"
                role="tab"
                aria-selected={t.id === active?.id}
                title={t.path}
                // shrinks with the tab; the name is cut in its own span, since a flex button does not cut its text
                className="h-auto min-w-0 shrink justify-start p-0 pl-2 text-xs"
                onClick={() => update((s) => ({ ...s, active: t.id }))}
              >
                <span className="truncate">{baseName(t.path)}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={tr("Đóng tab {name}", { name: baseName(t.path) })}
                className="mx-0.5 opacity-60 hover:opacity-100"
                onClick={() => close(t.id)}
              >
                <X className="size-3" />
              </Button>
            </div>
          ))}
          {saved.tabs.length === 0 && <span className="px-1 text-sm font-medium">ikePreview</span>}
        </div>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng ikePreview")} onClick={onClose}>
          <X />
        </Button>
      </div>
      {active ? (
        <FileView key={active.id + ":" + active.line} tab={active} />
      ) : (
        <div className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
          {tr('Bấm một đường dẫn file trong terminal rồi chọn "Xem trong ikePreview".')}
        </div>
      )}
    </aside>
  );
}
