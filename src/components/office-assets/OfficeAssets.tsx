import { useState } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ENV_SHARED, OFFICE_MAP_ENV, OFFICE_MAPS, setActiveMaps } from "@/office/scene.js";
import { type Item, drawn, finished, sizes, draw, ClipPlayer } from "@/components/office-assets/draw";

export type Kind = "maps" | "people" | "clips" | "textures" | "models";

const KINDS: [Kind, string][] = [
  ["maps", "Bản đồ"],
  ["people", "Nhân vật"],
  ["clips", "Hoạt cảnh"],
  ["textures", "Vật liệu"],
  ["models", "Nội thất"],
];

/** Where each kind comes from, shown under the large picture. */
const SOURCE: Record<Kind, string> = {
  maps: "ikeTerm · vẽ bằng code",
  people: "Microsoft Rocketbox · MIT",
  clips: "Microsoft Rocketbox · MIT; Quaternius, KayKit · CC0",
  textures: "Poly Haven · CC0",
  models: "Poly Haven · CC0",
};

/** Each map's overview without people, taken by e2e/office-people.spec.ts with MAP_SHOTS=1. */
const MAP_ITEMS: Item[] = OFFICE_MAPS.map(([id, code, name, set]) => ({ id: code || id, key: id, name, set, src: `/office/maps/${id}.webp` }));

/** The maps chosen for the Office menu, as saved (empty: the Office view uses the open floor). */
function chosenMaps(): string[] {
  try {
    return JSON.parse(localStorage.getItem("office.maps") ?? "[]");
  } catch {
    return [];
  }
}

/**
 * The sub-groups of a kind, or null for one flat list: maps by the draft set they come from (as in the drafts page),
 * scenery by where it is drawn: shared by several maps, one map's own, or no map yet.
 */
function groupsOf(kind: Kind, items: Item[], chosen: string[] = []): [string, Item[]][] | null {
  if (kind === "maps") {
    const rest = items.filter((it) => !chosen.includes(it.key!));
    return [
      [tr("Đang dùng"), items.filter((it) => chosen.includes(it.key!))] as [string, Item[]],
      ...[...new Set(rest.map((it) => it.set!))].map((set): [string, Item[]] => [tr(set), rest.filter((it) => it.set === set)]),
    ].filter(([, l]) => l.length);
  }
  if (kind !== "models" && kind !== "textures") return null;
  const users = (id: string) => Object.keys(OFFICE_MAP_ENV).filter((m) => OFFICE_MAP_ENV[m].includes(id)),
    shared = (id: string) => kind === "textures" || ENV_SHARED.includes(id) || users(id).length > 1, // every material is read for every map
    idOf = (it: Item) => it.key ?? it.id,
    out: [string, Item[]][] = [[tr("Dùng chung nhiều bản đồ"), items.filter((it) => shared(idOf(it)))]];
  for (const [id, code, name] of OFFICE_MAPS)
    out.push([(code ? code + " · " : "") + tr(name), items.filter((it) => !shared(idOf(it)) && users(idOf(it))[0] === id)]);
  out.push([tr("Chưa dùng ở bản đồ nào"), items.filter((it) => !shared(idOf(it)) && !users(idOf(it)).length)]);
  return out.filter(([, l]) => l.length);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

function Grid({
  items,
  wide,
  onOpen,
  chosen,
  onChoose,
}: {
  items: Item[];
  wide?: boolean;
  onOpen: (it: Item) => void;
  chosen?: string[];
  onChoose?: (it: Item) => void;
}) {
  return (
    <ul className={cn("grid gap-2", wide ? "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]")}>
      {items.map((it) => (
        <li key={it.id} className="relative">
          {onChoose && (
            <Button
              variant="ghost"
              size="icon-xs"
              type="button"
              onClick={() => onChoose(it)}
              aria-pressed={chosen!.includes(it.key!)}
              aria-label={tr("Dùng {name}", { name: tr(it.name) })}
              title={tr("Dùng trong Office")}
              className={cn(
                "absolute top-1.5 right-1.5 z-[1] grid size-6 place-items-center rounded-md border bg-background/80 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chosen!.includes(it.key!) && "border-primary bg-primary text-primary-foreground",
              )}
            >
              {chosen!.includes(it.key!) && <Check className="size-4" />}
            </Button>
          )}
          <Button
            variant="row"
            size="row"
            type="button"
            onClick={() => onOpen(it)}
            aria-label={tr(it.name)}
            title={`${tr(it.name)} · ${it.id}`}
            className="p-0 flex w-full flex-col overflow-hidden rounded-lg border bg-muted/40 text-left outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={it.src} alt="" loading="lazy" className={cn("w-full object-cover", wide ? "aspect-[4/3]" : "aspect-[2/3]")} />
            <span className="flex flex-col gap-0.5 px-2 py-1.5">
              <span className="line-clamp-2 min-h-8 text-xs leading-4 font-medium">{tr(it.name)}</span>
              <code className="truncate text-(length:--text-caption) text-muted-foreground">{it.id}</code>
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** How many of each kind one page shows: two rows of people at full width, two of the wider pictures. */
const PER: Record<Kind, number> = { maps: 12, people: 16, clips: 16, textures: 12, models: 12 };

/** One kind of asset: its heading with the count, one page of its items, and a pager when there is more than a page. */
function Paged({
  label,
  items,
  per,
  note,
  children,
}: {
  label: string;
  items: Item[];
  per: number;
  note: string;
  children: (page: Item[]) => React.ReactNode;
}) {
  const [at, setAt] = useState(0);
  const pages = Math.ceil(items.length / per),
    page = Math.min(at, pages - 1); // a filter can leave fewer pages than the one that was open
  return (
    <section aria-label={tr(label)} className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {tr(label)} · {items.length}
          {note && ` · ${note}`}
        </h3>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Trang trước")} disabled={page === 0} onClick={() => setAt(page - 1)}>
              <ChevronLeft />
            </Button>
            <span aria-live="polite" className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">
              {page + 1} / {pages}
            </span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Trang sau")} disabled={page === pages - 1} onClick={() => setAt(page + 1)}>
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      {children(items.slice(page * per, (page + 1) * per))}
    </section>
  );
}

/**
 * Settings → Asset Office: every map, person, clip, material and piece of furniture the Office view draws, with a picture.
 * Maps are files and show at once; the other kinds are drawn when their chip is chosen, one kind at a time.
 */
export function OfficeAssets() {
  const [, redraw] = useState(0);
  const [error, setError] = useState(false);
  const [kind, setKind] = useState<Kind>("maps");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<(Item & { kind: Kind }) | null>(null);
  const [chosen, setChosen] = useState(chosenMaps);
  const choose = (it: Item) => {
    const next = chosen.includes(it.key!) ? chosen.filter((id) => id !== it.key) : [...chosen, it.key!];
    setChosen(next);
    setActiveMaps(next);
  };
  const pick = (k: Kind) => {
    setKind(k);
    setError(false);
    if (k !== "maps" && !finished.has(k)) draw(k, () => redraw((n) => n + 1)).catch(() => setError(true));
  };
  // every word of the query, without accents, in the name or the id
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hit = (it: Item) => {
    const text = fold(`${tr(it.name)} ${it.id}`);
    return words.every((w) => text.includes(w));
  };
  const all = (k: Kind) => (k === "maps" ? MAP_ITEMS : drawn[k]);
  const items = (all(kind) ?? []).filter(hit);
  const done = kind === "maps" || finished.has(kind);
  const label = KINDS.find(([k]) => k === kind)![1];
  const note = sizes[kind] ? `${sizes[kind]!.toFixed(1)} MB` : "";
  const groups = groupsOf(kind, items, chosen);
  return (
    <div className="flex flex-col gap-5" aria-busy={!done}>
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 bg-card px-1 py-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          // Settings is one form: Enter here must not save it
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          aria-label={tr("Lọc asset")}
          placeholder={tr("Tìm theo tên hoặc mã…")}
          className="h-8 w-56"
        />
        <div role="group" aria-label={tr("Loại asset")} className="flex flex-wrap gap-1.5">
          {KINDS.map(([k, label]) => (
            <Button key={k} type="button" variant="outline" size="sm" aria-pressed={kind === k} onClick={() => pick(k)}>
              {tr(label)} {all(k) && <span className="text-muted-foreground tabular-nums">{all(k)!.filter(hit).length}</span>}
            </Button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {tr("Thiếu thư mục public/office/people/.")}
        </p>
      )}
      {!error && !items.length && <p className="text-sm text-muted-foreground">{done ? tr("Không có asset nào khớp.") : tr("Đang đọc…")}</p>}
      {items.length > 0 &&
        (groups ? (
          <section aria-label={tr(label)} className="flex flex-col gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {tr(label)} · {items.length}
              {note && ` · ${note}`}
            </h3>
            {kind === "maps" && !chosen.length && (
              <p className="text-xs text-muted-foreground">{tr("Chưa chọn bản đồ nào: Office dùng Sàn mở. Chọn nhiều bản đồ để đổi qua lại trong Office.")}</p>
            )}
            {groups.map(([name, list]) => (
              <div key={name} role="group" aria-label={name} className="flex flex-col gap-1.5">
                <h4 className="text-xs font-medium">
                  {name} <span className="text-muted-foreground tabular-nums">{list.length}</span>
                </h4>
                <Grid items={list} wide onOpen={(it) => setOpen({ ...it, kind })} {...(kind === "maps" && { chosen, onChoose: choose })} />
              </div>
            ))}
          </section>
        ) : (
          <Paged key={kind} label={label} items={items} per={PER[kind]} note={note}>
            {(page) => <Grid items={page} wide={kind === "textures" || kind === "models"} onOpen={(it) => setOpen({ ...it, kind })} />}
          </Paged>
        ))}
      <Dialog open={!!open} onOpenChange={(on) => !on && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          {open && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle>{tr(open.name)}</DialogTitle>
                <DialogDescription>
                  <code>{open.id}</code> · {SOURCE[open.kind]}
                </DialogDescription>
              </DialogHeader>
              {open.kind === "clips" ? (
                <ClipPlayer clip={open.id} label={tr(open.name)} />
              ) : (
                <img src={open.src} alt={tr(open.name)} className="max-h-[70vh] w-full rounded-lg bg-muted/40 object-contain" />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
