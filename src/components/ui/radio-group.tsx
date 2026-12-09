"use client";

import * as React from "react";
import { cn } from "cn";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn("grid w-full gap-2", className)} {...props} />;
}

function RadioGroupItem({ className, size = "default", ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item> & { size?: "sm" | "default" | "lg" }) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      data-size={size}
      className={cn(
        "group/radio-group-item peer relative flex aspect-square size-4 shrink-0 data-[size=lg]:size-5 data-[size=sm]:size-3.5 rounded-full border border-input outline-none group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary",
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator data-slot="radio-group-indicator" className="flex size-full items-center justify-center">
        <span className="absolute top-1/2 left-1/2 size-2 group-data-[size=lg]/radio-group-item:size-2.5 group-data-[size=sm]/radio-group-item:size-1.5 -translate-x-1/2 -translate-y-1/2 animate-pop rounded-full bg-primary-foreground" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
}

/** An option that is a whole bordered row: the radio, then its text. The picked row is tinted; a disabled one dims. Put it inside a RadioGroup. */
function RadioCard({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="radio-card"
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 transition-colors has-disabled:pointer-events-none has-disabled:opacity-50 has-aria-checked:border-ring has-aria-checked:bg-muted/50",
        className,
      )}
      {...props}
    />
  );
}

export { RadioGroup, RadioGroupItem, RadioCard };
