import { useRef, useState } from "react";
import { tr } from "@/lib/i18n";
import { GAP, css, minSize, nodeAt, setSizes, toPx, type Divider, type PaneNode } from "@/lib/paneTree";
import { endDrag, startDrag } from "@/lib/terminals";

type Props = {
  tree: PaneNode;
  dividers: Divider[];
  onChange: (next: PaneNode) => void;
};

/** Drag handles between the panes of each branch of the split tree. Sits in the box the panes are laid out in. */
export function PaneDividers({ tree, dividers, onChange }: Props) {
  const [on, setOn] = useState<string | null>(null);
  const frame = useRef(0);
  const latest = useRef<PaneNode | null>(null);
  const handle = (d: Divider) => {
    const row = d.dir === "row";
    const branch = nodeAt(tree, d.path);
    if ("pane" in branch) return null;
    const f = branch.sizes;
    const move = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box = e.currentTarget.parentElement!.getBoundingClientRect();
      const size = row ? box.width : box.height;
      const free = toPx(d.free, size);
      const at = (row ? e.clientX - box.left : e.clientY - box.top) - toPx(d.origin, size) - (d.i - 1) * GAP - GAP / 2;
      const lo = f.slice(0, d.i - 1).reduce((a, b) => a + b, 0);
      const hi = lo + f[d.i - 1] + f[d.i];
      // Neither side gets smaller than its panes' minimum size.
      const least = (k: PaneNode) => (row ? minSize(k).w : minSize(k).h) / free;
      const cum = Math.min(hi - least(branch.kids[d.i]), Math.max(lo + least(branch.kids[d.i - 1]), at / free));
      if (!(cum > lo && cum < hi)) return;
      const next = [...f];
      next[d.i - 1] = cum - lo;
      next[d.i] = hi - cum;
      // One layout per frame, with the latest position: a pointer reports more moves than the screen draws, and each one re-renders the app.
      latest.current = setSizes(tree, d.path, next);
      frame.current ||= requestAnimationFrame(() => {
        frame.current = 0;
        if (latest.current) onChange(latest.current);
      });
    };
    const r = d.rect;
    const key = `${d.path.join(".")}:${d.i}`;
    return (
      <div
        key={key}
        role="separator"
        aria-orientation={row ? "vertical" : "horizontal"}
        aria-label={row ? tr("Đổi độ rộng pane") : tr("Đổi độ cao pane")}
        title={tr("Kéo để đổi cỡ, bấm đúp để chia đều")}
        data-active={on === key || undefined}
        style={{ left: css(r.x), top: css(r.y), width: css(r.w), height: css(r.h) }}
        className={`absolute z-10 touch-none ${row ? "cursor-col-resize after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2" : "cursor-row-resize after:inset-x-0 after:top-1/2 after:h-0.5 after:-translate-y-1/2"} after:pointer-events-none after:absolute after:rounded-full after:transition-colors hover:after:bg-primary data-[active]:after:bg-primary`}
        onPointerDown={(e) => {
          e.preventDefault(); // no text selection starts from the handle
          e.currentTarget.setPointerCapture(e.pointerId);
          setOn(key);
          startDrag(row ? "col-resize" : "row-resize");
        }}
        onPointerUp={() => setOn(null)}
        onLostPointerCapture={() => {
          setOn(null);
          endDrag();
        }}
        onPointerMove={move}
        onDoubleClick={() =>
          onChange(
            setSizes(
              tree,
              d.path,
              f.map(() => 1 / f.length),
            ),
          )
        }
      />
    );
  };
  return <>{dividers.map(handle)}</>;
}
