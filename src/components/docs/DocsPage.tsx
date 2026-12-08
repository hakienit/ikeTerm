import { useMemo, useState } from "react";
import { MarkdownView } from "@/components/preview/TextViews";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";

// The guides and the FRD of each module, from docs/, built into this page's own chunk: there in every build and read offline (IKE-239).
const FILES = import.meta.glob<string>(["/docs/guide/*.md", "/docs/frd/*.md"], { query: "?raw", import: "default", eager: true });
const GROUPS = ["Hướng dẫn", "FRD"] as const;
const DOCS = Object.entries(FILES)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, text]) => ({
    id: path,
    group: path.startsWith("/docs/guide/") ? GROUPS[0] : GROUPS[1],
    title: (/^# (.+)$/m.exec(text)?.[1] ?? path).replace(/^FRD: /, ""),
    text,
  }));

export default function DocsPage() {
  const [sel, setSel] = useState(DOCS.find((d) => d.group === GROUPS[0])?.id ?? DOCS[0]?.id);
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? DOCS.filter((d) => `${d.title}\n${d.text}`.toLowerCase().includes(s)) : DOCS;
  }, [q]);
  const doc = DOCS.find((d) => d.id === sel);
  return (
    <section aria-label={tr("Trang tài liệu")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
      <div className="grid min-h-0 flex-1 grid-cols-[14.5rem_minmax(0,1fr)] @container">
        <nav aria-label={tr("Mục tài liệu")} className="flex flex-col gap-0.5 overflow-y-auto border-r bg-sidebar p-2.5">
          <div className="sticky -top-2.5 z-10 -mx-2.5 -mt-2.5 mb-2 bg-sidebar px-2.5 pt-2.5 pb-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Tìm trong tài liệu…")} aria-label={tr("Tìm")} className="h-8 text-xs" />
          </div>
          {GROUPS.map((g) => {
            const list = shown.filter((d) => d.group === g);
            return list.length === 0 ? null : (
              <div key={g} className="flex flex-col gap-0.5">
                <span className="mt-3 mb-1 px-2 text-(length:--text-2xs) font-semibold tracking-wider text-muted-foreground uppercase">{tr(g)}</span>
                {list.map((d) => (
                  <Button
                    key={d.id}
                    variant="row"
                    size="row"
                    className="py-1.5 text-(length:--text-compact)"
                    aria-current={sel === d.id ? "true" : undefined}
                    onClick={() => setSel(d.id)}
                  >
                    {d.title}
                  </Button>
                ))}
              </div>
            );
          })}
          {shown.length === 0 && <p className="px-2 text-xs text-muted-foreground">{tr("Không có tài liệu nào khớp.")}</p>}
        </nav>
        <div className="min-h-0 overflow-y-auto">{doc && <MarkdownView key={doc.id} text={doc.text} path="" />}</div>
      </div>
    </section>
  );
}
