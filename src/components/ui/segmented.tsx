import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Box = { left: number; top: number; width: number; height: number };

/**
 * A segmented control: a small group of options, one of them picked. Each option is a button with `aria-pressed`, so it reads
 * as a toggle in the group named by `label`. The picked option's tint is one shape that slides to the new option.
 */
function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "xs",
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, React.ReactNode])[] | readonly { value: T; label: React.ReactNode; title?: string; ariaLabel?: string; disabled?: boolean }[];
  label: string;
  size?: "xs" | "sm" | "default" | "lg";
  className?: string;
}) {
  const items = (options as readonly unknown[]).map((o) =>
    Array.isArray(o)
      ? { value: o[0] as T, label: o[1] as React.ReactNode }
      : (o as { value: T; label: React.ReactNode; title?: string; ariaLabel?: string; disabled?: boolean }),
  );
  const root = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState<Box | null>(null);
  // The first placement jumps; every later one slides.
  const [slides, setSlides] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('[aria-pressed="true"]');
      setBox(on ? { left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight } : null);
    };
    place();
    // Anything that moves or resizes an option moves the tint: the group, the options, and the font arriving late.
    const watch = new ResizeObserver(place);
    watch.observe(el);
    for (const b of el.querySelectorAll("button")) watch.observe(b);
    void document.fonts?.ready.then(place);
    window.addEventListener("iketerm-ui", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("iketerm-ui", place);
    };
  }, [value, items.length, size]);
  React.useEffect(() => {
    if (box) setSlides(true);
  }, [box]);
  return (
    <div
      ref={root}
      role="group"
      aria-label={label}
      data-slot="segmented"
      data-measured={box !== null}
      className={cn("group/seg relative inline-flex w-fit max-w-full flex-wrap gap-1 rounded-lg border p-1", className)}
    >
      {box && (
        <span
          aria-hidden
          data-slot="segmented-indicator"
          className={cn(
            "pointer-events-none absolute rounded-[min(var(--radius-md),10px)] bg-primary/15",
            slides && "transition-[left,top,width,height] duration-(--duration-base) ease-(--ease-out)",
          )}
          style={box}
        />
      )}
      {items.map((o) => (
        <Button
          key={o.value}
          type="button"
          variant="segment"
          size={size}
          aria-pressed={value === o.value}
          title={"title" in o ? o.title : undefined}
          aria-label={"ariaLabel" in o ? o.ariaLabel : undefined}
          disabled={"disabled" in o ? o.disabled : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

export { Segmented };
