import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LANGS, setLang, tr, useLang } from "@/lib/i18n";
import { terminals } from "@/lib/terminals";
import { applyDockIcon } from "@/lib/logo";
import { THEMES, applyTheme, currentThemeId } from "@/lib/themes";
import { cn } from "@/lib/utils";

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** Picks the language and the color theme. A choice applies at once, to the app and to every terminal, and is kept across restarts. */
export function AppearanceDialog({ open, onOpenChange }: Props) {
  const [current, setCurrent] = useState(currentThemeId);
  const lang = useLang();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tr("Giao diện")}</DialogTitle>
          <DialogDescription>{tr("Chọn ngôn ngữ và bảng màu. Áp dụng ngay và được nhớ cho lần mở sau.")}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={tr("Ngôn ngữ")} className="flex gap-2">
          {LANGS.map((l) => (
            <Button key={l.id} type="button" role="radio" aria-checked={l.id === lang} variant={l.id === lang ? "secondary" : "outline"} size="sm" onClick={() => setLang(l.id)}>
              {l.label}
            </Button>
          ))}
        </div>
        <div role="radiogroup" aria-label={tr("Chủ đề")} className="grid grid-cols-2 gap-3">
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
                className={cn("flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50", on && "border-primary bg-muted")}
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
      </DialogContent>
    </Dialog>
  );
}
