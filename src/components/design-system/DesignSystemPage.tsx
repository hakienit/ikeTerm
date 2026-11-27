import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Switch } from "@/components/ui/switch";
import { ChevronRight } from "lucide-react";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { ENTRIES, type Control, type Entry, type Vals } from "@/components/design-system/entries";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const RULES: [string, string][] = [
  ["Không HTML thuần cho thứ bấm hoặc nhập", "button, select, table, checkbox, radio đều đi qua component trong src/components/ui."],
  [
    "Mặt phẳng: Card; hàng chọn: RadioCard",
    "Không tự viết rounded-xl border bg-card. Card có tone (inset, dashed, warning, success, error); RadioCard cho hàng radio; Alert cho ghi chú; Badge cho nhãn trạng thái.",
  ],
  ["Hàng, thẻ bấm được: Button row hoặc card", "Căn trái, xuống dòng, nền khi aria-pressed hoặc aria-current."],
  ["Vài lựa chọn: Segmented; danh sách dài: PickSelect", "Segmented tự xuống dòng khi hẹp, không tràn khung."],
  ["Một nút chính mỗi màn hình", "Nút khác dùng outline, ghost hoặc secondary."],
  ["Màu qua token", "bg-card, text-muted-foreground, text-state-busy… để mọi theme đúng."],
  ["Đệm theo thang 4 px", "Khối nội dung p-3 hoặc p-4; giữa các khối gap-3 hoặc gap-4; danh sách chọn có đệm trong."],
  ["Chữ dài trong ô hẹp", "truncate một dòng hoặc xuống dòng; không tràn khỏi khung."],
  ["Nút chỉ có biểu tượng có aria-label", "Thêm title nếu ý nghĩa không hiển nhiên."],
];
const COLORS: [string, string][] = [
  ["Bề mặt", "background card popover muted border primary foreground muted-foreground destructive"],
  ["Trạng thái agent", "state-busy state-waiting state-shell state-error"],
  ["Màu gọi tên (cùng mọi theme)", "kind-* loại monitor, tool-github, flow-* luồng giữa agent, code-* màu code"],
];
const STATIC = [
  { id: "rules", group: "Token", label: "Quy tắc dùng" },
  { id: "colors", group: "Token", label: "Màu" },
  { id: "type", group: "Token", label: "Chữ, bo góc, khoảng cách" },
  { id: "motion", group: "Token", label: "Chuyển động" },
] as const;
const isMac = navigator.platform.startsWith("Mac");
const TABS = ["see", "matrix", "code", "guide"] as const;
const TAB_LABEL = { see: "Xem thử", matrix: "Variant × size", code: "Code", guide: "Nên / Không nên" } as const;

function copy(s: string) {
  try {
    void navigator.clipboard.writeText(s);
  } catch {
    // clipboard blocked: the code stays selectable
  }
}

function ControlField({ c, value, onChange }: { c: Control; value: string | boolean; onChange: (v: string | boolean) => void }) {
  if (c.kind === "bool")
    return (
      <Label className="flex items-center gap-2 text-xs font-normal">
        <Checkbox checked={value === true} onCheckedChange={(v) => onChange(v === true)} />
        {tr(c.name)}
      </Label>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs font-normal text-muted-foreground">{tr(c.name)}</Label>
      {c.kind === "select" ? (
        <PickSelect label={tr(c.name)} value={String(value)} onChange={onChange} options={c.options.map((o) => [o, o] as const)} />
      ) : (
        <Input value={String(value)} onChange={(e) => onChange(e.target.value)} aria-label={tr(c.name)} className="h-8 text-xs" />
      )}
    </div>
  );
}

function Stage({ bg, children }: { bg: string; children: ReactNode }) {
  return (
    <div
      className={cn("flex min-h-72 flex-wrap items-center justify-center gap-3 rounded-xl border p-8", bg === "card" ? "bg-card" : "bg-background")}
      style={
        bg === "dots"
          ? {
              backgroundImage: "radial-gradient(color-mix(in oklab, var(--muted-foreground) 25%, transparent) 1px, transparent 1px)",
              backgroundSize: "14px 14px",
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}

function ComponentPage({ e }: { e: Entry }) {
  const [vals, setVals] = useState<Vals>(() => Object.fromEntries(e.controls.map((c) => [c.name, c.value])));
  const [bg, setBg] = useState("dots");
  const tabs = TABS.filter((t) => (t === "matrix" ? !!e.matrix : t === "guide" ? e.guide.length > 0 : true));
  const [tab, setTab] = useState<(typeof TABS)[number]>("see");
  const code = e.code(vals);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_17rem]">
      <main className="flex min-h-0 flex-col">
        <header className="flex flex-col gap-1 px-8 pt-6">
          <span className="text-xs text-muted-foreground">
            {tr(e.group)} › {e.label}
          </span>
          <h1 className="text-xl font-semibold">{e.label}</h1>
          <p className="max-w-[62ch] text-sm text-muted-foreground">{tr(e.intro)}</p>
          <Segmented
            label={tr("Mục của component")}
            size="sm"
            className="mt-3"
            value={tab}
            onChange={setTab}
            options={tabs.map((t) => [t, tr(TAB_LABEL[t])] as const)}
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-5">
          {tab === "see" && <Stage bg={bg}>{e.render(vals)}</Stage>}
          {tab === "matrix" && <Card className="p-2">{e.matrix?.()}</Card>}
          {tab === "code" && (
            <Card className="relative">
              <Button size="xs" variant="outline" className="absolute top-2 right-2" onClick={() => copy(code)}>
                {tr("Chép")}
              </Button>
              <pre className="overflow-x-auto p-4 pr-20 font-mono text-xs leading-6" aria-label={tr("Code mẫu")}>
                {code}
              </pre>
            </Card>
          )}
          {tab === "guide" && (
            <div className="grid gap-3 @2xl:grid-cols-2">
              {e.guide.map((g, i) => (
                <figure key={i} className="flex flex-col overflow-hidden rounded-xl border">
                  <div className="flex min-h-28 items-center justify-center gap-2 bg-background p-6">{g.node}</div>
                  <figcaption className={cn("border-t-[3px] px-3 py-2.5 text-xs", g.good ? "border-state-busy" : "border-state-error")}>
                    <b className={cn("block", g.good ? "text-state-busy" : "text-state-error")}>{tr(g.title)}</b>
                    {tr(g.text)}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      </main>
      <aside aria-label={tr("Điều khiển")} className="flex flex-col gap-3.5 overflow-y-auto border-l bg-sidebar p-4">
        <h2 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Điều khiển")}</h2>
        {e.controls.length === 0 && <p className="text-xs text-muted-foreground">{tr("Thành phần này không có điều khiển.")}</p>}
        {e.controls.map((c) => (
          <ControlField key={c.name} c={c} value={vals[c.name]} onChange={(v) => setVals((s) => ({ ...s, [c.name]: v }))} />
        ))}
        <Separator />
        <h2 className="text-(length:--text-caption) font-semibold tracking-wider text-muted-foreground uppercase">{tr("Canvas")}</h2>
        <Segmented
          label={tr("Nền canvas")}
          value={bg}
          onChange={setBg}
          options={
            [
              ["bg", tr("nền")],
              ["card", "card"],
              ["dots", tr("lưới")],
            ] as const
          }
        />
      </aside>
    </div>
  );
}

function Doc({ crumb, title, lead, children }: { crumb: string; title: string; lead: string; children: ReactNode }) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-6">
        <header className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{tr(crumb)}</span>
          <h1 className="text-xl font-semibold">{tr(title)}</h1>
          <p className="max-w-[62ch] text-sm text-muted-foreground">{tr(lead)}</p>
        </header>
        {children}
      </div>
    </main>
  );
}

function Swatch({ n }: { n: string }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="h-14" style={{ background: `var(--${n})` }} />
      <div className="flex flex-col px-2.5 py-2">
        <code className="text-(length:--text-caption)">{n}</code>
        <code className="text-(length:--text-caption) text-muted-foreground">--{n}</code>
      </div>
    </div>
  );
}

function TypePage() {
  return (
    <Doc crumb="Token" title="Chữ, bo góc, khoảng cách" lead="Một thang dùng chung cho cả app, kể cả thanh cuộn.">
      <Card size="lg" className="flex flex-col gap-1">
        <span className="text-lg font-semibold">text-lg · {tr("Tiêu đề trang")}</span>
        <span className="text-base font-semibold">text-base · {tr("Tiêu đề khối")}</span>
        <span className="text-sm">text-sm · {tr("Nội dung")}</span>
        <span className="text-xs text-muted-foreground">text-xs · {tr("Chú thích")}</span>
        <span className="font-mono text-xs">font-mono · HBA-569</span>
      </Card>
      <Card size="lg" className="flex flex-wrap items-end gap-3">
        {["rounded-md", "rounded-lg", "rounded-xl", "rounded-full"].map((r) => (
          <div key={r} className="flex flex-col items-center gap-1">
            <div className={`size-12 border bg-muted ${r}`} />
            <code className="text-(length:--text-caption) text-muted-foreground">{r}</code>
          </div>
        ))}
        {[1, 2, 3, 4, 6].map((n) => (
          <div key={n} className="flex flex-col items-center gap-1">
            <div className="h-12 bg-primary/60" style={{ width: n * 4 }} />
            <code className="text-(length:--text-caption) text-muted-foreground">p-{n}</code>
          </div>
        ))}
      </Card>
      <Card size="default" className="h-28 overflow-y-auto text-xs text-muted-foreground" aria-label={tr("Mẫu thanh cuộn")} tabIndex={0}>
        {Array.from({ length: 14 }, (_, i) => (
          <p key={i}>{tr("Thanh cuộn chung của app, dòng {n}", { n: i + 1 })}</p>
        ))}
      </Card>
    </Doc>
  );
}

const SPEEDS: [string, string, string][] = [
  ["fast", "120ms", "Bấm, hover, đổi màu."],
  ["base", "180ms", "Mở popup, gập mở, công tắc."],
  ["slow", "260ms", "Dịch chuyển lớn, nền hộp thoại."],
];

function MotionPage() {
  const [go, setGo] = useState(false);
  return (
    <Doc crumb="Token" title="Chuyển động" lead="Ba tốc độ và một đường cong cho cả app. Người bật giảm chuyển động trong hệ thống thì mọi hiệu ứng tắt.">
      <Card as="section" size="lg" aria-label={tr("Tốc độ")} className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">{tr("Tốc độ")}</h2>
          <Button size="xs" variant="outline" onClick={() => setGo((g) => !g)}>
            {tr("Chạy thử")}
          </Button>
        </div>
        {SPEEDS.map(([n, ms, use]) => (
          <div key={n} className="grid grid-cols-[7rem_1fr] items-center gap-3">
            <div className="flex flex-col">
              <code className="text-xs">duration-{n}</code>
              <span className="text-(length:--text-caption) text-muted-foreground">
                {ms} · {tr(use)}
              </span>
            </div>
            <div className="h-6 rounded-full bg-muted p-1">
              <div
                className="size-4 rounded-full bg-primary ease-(--ease-out)"
                style={{
                  transform: go ? "translateX(calc(min(100cqw, 28rem) - 1rem))" : "none",
                  transition: `transform var(--duration-${n})`,
                  containerType: "normal",
                }}
              />
            </div>
          </div>
        ))}
        <code className="text-(length:--text-caption) text-muted-foreground">ease-out: cubic-bezier(0.2, 0, 0, 1)</code>
      </Card>
      <Card as="section" size="lg" aria-label={tr("Hiệu ứng có sẵn")} className="grid gap-3 @2xl:grid-cols-2">
        <h2 className="text-sm font-semibold @2xl:col-span-2">{tr("Hiệu ứng có sẵn")}</h2>
        <Collapsible className="rounded-lg border px-3 py-2 text-sm">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-1.5 text-left">
            <ChevronRight className="size-4 transition-transform duration-(--duration-base) in-data-[state=open]:rotate-90" />
            animate-fold-*
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2 text-xs text-muted-foreground">{tr("Gập mở theo chiều cao thật của nội dung.")}</CollapsibleContent>
        </Collapsible>
        <div className="flex items-center gap-4 rounded-lg border px-3 py-2 text-sm">
          <Switch defaultChecked aria-label={tr("Mẫu Switch")} />
          <Checkbox defaultChecked aria-label={tr("Mẫu Checkbox")} />
          animate-pop
        </div>
      </Card>
    </Doc>
  );
}

/**
 * The design system as a page over the whole window: a tree of rules, tokens and components on the left, and for each
 * component a canvas drawn with the real component, a matrix of its variants, sample code and do/don't pairs, with the
 * values to change in a panel on the right. It draws the app's own components, so it cannot drift from them.
 */
export function DesignSystemPage({ onClose }: { onClose: () => void }) {
  const [sel, setSel] = useState("button");
  const [q, setQ] = useState("");
  // Esc leaves this page only; Settings underneath keeps its own Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open list or menu takes Esc first.
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[data-radix-popper-content-wrapper], [role=listbox], [role=menu]")) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const items = useMemo(() => [...STATIC, ...ENTRIES].filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase())), [q]);
  const groups = ["Token", "Component", "Mẫu ghép"] as const;
  const entry = ENTRIES.find((e) => e.id === sel);
  return (
    <section aria-label={tr("Trang Design system")} className="fixed inset-0 z-50 flex flex-col bg-background text-foreground">
      <div data-tauri-drag-region className={cn("flex h-[48px] shrink-0 items-center gap-3 border-b bg-sidebar pr-4", isMac ? "pl-[96px]" : "pl-4")}>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft data-icon="inline-start" />
          {tr("Quay lại")}
        </Button>
        <b data-tauri-drag-region className="text-sm">
          {tr("Design system")}
        </b>
        <span className="ml-auto text-xs text-muted-foreground">{tr("Theo theme đang chọn. Đổi theme ở mục Giao diện để xem lại.")}</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[14.5rem_minmax(0,1fr)] @container">
        <nav aria-label={tr("Mục design system")} className="flex flex-col gap-0.5 overflow-y-auto border-r bg-sidebar p-2.5">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Tìm component, token…")}
            aria-label={tr("Tìm")}
            className="mb-2 h-8 text-xs"
          />
          {groups.map((g) => {
            const list = items.filter((i) => i.group === g);
            return list.length === 0 ? null : (
              <div key={g} className="flex flex-col gap-0.5">
                <span className="mt-3 mb-1 px-2 text-(length:--text-2xs) font-semibold tracking-wider text-muted-foreground uppercase">{tr(g)}</span>
                {list.map((i) => (
                  <Button
                    key={i.id}
                    variant="row"
                    size="row"
                    className="py-1.5 text-(length:--text-compact)"
                    aria-current={sel === i.id ? "true" : undefined}
                    onClick={() => setSel(i.id)}
                  >
                    {tr(i.label)}
                  </Button>
                ))}
              </div>
            );
          })}
        </nav>
        {entry ? (
          <ComponentPage key={entry.id} e={entry} />
        ) : sel === "rules" ? (
          <Doc crumb="Token" title="Quy tắc dùng" lead="Áp cho mọi màn hình của ikeTerm. Review giao diện đối chiếu với danh sách này.">
            <ol className="flex flex-col gap-2">
              {RULES.map(([h, p], i) => (
                <Card as="li" size="lg" key={h} className="grid grid-cols-[1.75rem_1fr] gap-3">
                  <span className="grid size-6 place-items-center rounded-full bg-muted text-xs text-muted-foreground">{i + 1}</span>
                  <div>
                    <b className="text-sm">{tr(h)}</b>
                    <p className="text-xs text-muted-foreground">{tr(p)}</p>
                  </div>
                </Card>
              ))}
            </ol>
          </Doc>
        ) : sel === "colors" ? (
          <Doc crumb="Token" title="Màu" lead="Theo theme đang chọn. Luôn dùng class token, không viết mã màu.">
            {COLORS.map(([title, names]) => (
              <section key={title} aria-label={tr(title)} className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold">{tr(title)}</h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
                  {names.split(" ").map((n) => (
                    <Swatch key={n} n={n} />
                  ))}
                </div>
              </section>
            ))}
          </Doc>
        ) : sel === "motion" ? (
          <MotionPage />
        ) : (
          <TypePage />
        )}
      </div>
    </section>
  );
}
