import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

function Switch({ className, size = "default", ...props }: React.ComponentProps<typeof SwitchPrimitive.Root> & { size?: "sm" | "default" | "lg" }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch inline-flex h-5 w-9 shrink-0 data-[size=lg]:h-6 data-[size=lg]:w-11 data-[size=sm]:h-4 data-[size=sm]:w-7 items-center rounded-full border border-transparent transition-colors duration-(--duration-base) ease-(--ease-out) outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 group-data-[size=lg]/switch:size-5 group-data-[size=sm]/switch:size-3 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-(--duration-base) ease-(--ease-out) data-[state=checked]:translate-x-4 group-data-[size=lg]/switch:data-[state=checked]:translate-x-5 group-data-[size=sm]/switch:data-[state=checked]:translate-x-3 data-[state=unchecked]:translate-x-0.5"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
