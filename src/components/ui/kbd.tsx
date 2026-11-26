import { cn } from "cn";

function Kbd({ className, size = "default", ...props }: React.ComponentProps<"kbd"> & { size?: "sm" | "default" | "lg" }) {
  return (
    <kbd
      data-slot="kbd"
      data-size={size}
      className={cn(
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1.5 font-sans text-xs data-[size=lg]:h-6 data-[size=lg]:min-w-6 data-[size=lg]:px-2 data-[size=lg]:text-sm data-[size=sm]:h-4 data-[size=sm]:min-w-4 data-[size=sm]:px-1 data-[size=sm]:text-(length:--text-2xs) font-medium text-muted-foreground select-none in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:text-background dark:in-data-[slot=tooltip-content]:bg-background/10 [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <kbd data-slot="kbd-group" className={cn("inline-flex items-center gap-1", className)} {...props} />;
}

export { Kbd, KbdGroup };
