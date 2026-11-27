import { useRef, useState } from "react";
import { tr } from "@/lib/i18n";
import { endDrag, startDrag } from "@/lib/terminals";

const GAP = 14; // px, the grid's `gap-3.5`
const MIN = 0.12; // smallest share of a track

export type Splits = { cols: number[]; rows: number[] };

const equal = (n: number) => Array<number>(n).fill(1 / n);
const sum = (a: number[], to: number) => a.slice(0, to).reduce((x, y) => x + y, 0);

/** Track sizes as fractions that add up to 1, so a resize of the window keeps the ratio. `saved` (one entry per layout) lives in the caller, which stores it with the session. */
export function usePaneSplits(cols: number, rows: number, saved: Record<string, Splits>, setSaved: (next: Record<string, Splits>) => void) {
  const key = `${cols}x${rows}`;
  const splits = saved[key] ?? { cols: equal(cols), rows: equal(rows) };
  const set = (next: Splits) => setSaved({ ...saved, [key]: next });
  return { splits, set, template: (f: number[]) => f.map((x) => `minmax(0, ${x}fr)`).join(" ") };
}

type Props = {
  splits: Splits;
  onChange: (next: Splits) => void;
  /** With 3 panes the left one spans both rows, so the row divider covers the right column only. */
  rowsRightOnly: boolean;
};

/** Drag handles on the boundaries between grid tracks. Must sit in an element that covers the grid's content box. */
export function PaneDividers({ splits, onChange, rowsRightOnly }: Props) {
  const [axis, setAxis] = useState<"cols" | "rows" | null>(null);
  const frame = useRef(0);
  const latest = useRef<Splits | null>(null);
  const handle = (kind: "cols" | "rows", i: number) => {
    const f = splits[kind];
    const move = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box = e.currentTarget.parentElement!.getBoundingClientRect();
      const size = kind === "cols" ? box.width : box.height;
      const at = (kind === "cols" ? e.clientX - box.left : e.clientY - box.top) - (i - 1) * GAP - GAP / 2;
      const lo = sum(f, i - 1);
      const hi = sum(f, i + 1);
      const cum = Math.min(hi - MIN, Math.max(lo + MIN, at / (size - (f.length - 1) * GAP)));
      const next = [...f];
      next[i - 1] = cum - lo;
      next[i] = hi - cum;
      // One layout per frame, with the latest position: a pointer reports more moves than the screen draws, and each one re-renders the app.
      latest.current = { ...splits, [kind]: next };
      frame.current ||= requestAnimationFrame(() => {
        frame.current = 0;
        if (latest.current) onChange(latest.current);
      });
    };
    const pos = `calc((100% - ${(f.length - 1) * GAP}px) * ${sum(f, i)} + ${(i - 1) * GAP}px)`;
    const style =
      kind === "cols"
        ? { left: pos, top: 0, bottom: 0, width: GAP }
        : { top: pos, right: 0, height: GAP, left: rowsRightOnly ? `calc((100% - ${GAP}px) * ${splits.cols[0]} + ${GAP}px)` : 0 };
    return (
      <div
        key={`${kind}${i}`}
        role="separator"
        aria-orientation={kind === "cols" ? "vertical" : "horizontal"}
        aria-label={kind === "cols" ? tr("Đổi độ rộng pane") : tr("Đổi độ cao pane")}
        title={tr("Kéo để đổi cỡ, bấm đúp để chia đều")}
        data-active={axis === kind || undefined}
        style={style}
        className={`pointer-events-auto absolute z-10 touch-none ${kind === "cols" ? "cursor-col-resize after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2" : "cursor-row-resize after:inset-x-0 after:top-1/2 after:h-0.5 after:-translate-y-1/2"} after:pointer-events-none after:absolute after:rounded-full after:transition-colors hover:after:bg-primary data-[active]:after:bg-primary`}
        onPointerDown={(e) => {
          e.preventDefault(); // no text selection starts from the handle
          e.currentTarget.setPointerCapture(e.pointerId);
          setAxis(kind);
          startDrag(kind === "cols" ? "col-resize" : "row-resize");
        }}
        onPointerUp={() => setAxis(null)}
        onLostPointerCapture={() => {
          setAxis(null);
          endDrag();
        }}
        onPointerMove={move}
        onDoubleClick={() => onChange({ ...splits, [kind]: equal(f.length) })}
      />
    );
  };
  return (
    <div className="pointer-events-none absolute inset-3.5">
      {splits.cols.slice(1).map((_, i) => handle("cols", i + 1))}
      {splits.rows.slice(1).map((_, i) => handle("rows", i + 1))}
    </div>
  );
}
