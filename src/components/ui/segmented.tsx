import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A segmented control: a small group of options, one of them picked. Each option is a button with `aria-pressed`, so it reads
 * as a toggle in the group named by `label`.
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
  options: readonly (readonly [T, React.ReactNode])[] | readonly { value: T; label: React.ReactNode; title?: string; disabled?: boolean }[];
  label: string;
  size?: "xs" | "sm";
  className?: string;
}) {
  const items = (options as readonly unknown[]).map((o) =>
    Array.isArray(o) ? { value: o[0] as T, label: o[1] as React.ReactNode } : (o as { value: T; label: React.ReactNode; title?: string; disabled?: boolean }),
  );
  return (
    <div role="group" aria-label={label} data-slot="segmented" className={cn("inline-flex w-fit gap-0.5 rounded-lg border p-0.5", className)}>
      {items.map((o) => (
        <Button
          key={o.value}
          type="button"
          variant="segment"
          size={size}
          aria-pressed={value === o.value}
          title={"title" in o ? o.title : undefined}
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
