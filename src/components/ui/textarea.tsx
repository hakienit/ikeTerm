import * as React from "react";
import { cn } from "cn";

function Textarea({ className, size = "default", ...props }: Omit<React.ComponentProps<"textarea">, "size"> & { size?: "sm" | "default" | "lg" }) {
  return (
    <textarea
      data-slot="textarea"
      data-size={size}
      className={cn(
        "flex field-sizing-content w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm data-[size=default]:min-h-16 data-[size=lg]:min-h-24 data-[size=lg]:px-3.5 data-[size=lg]:py-2.5 data-[size=sm]:min-h-12 data-[size=sm]:px-2.5 data-[size=sm]:py-1.5 data-[size=sm]:text-xs transition-[color,background-color,border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out) outline-none hover:border-foreground/25 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
