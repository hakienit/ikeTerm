import * as React from "react";
import { cn } from "@/lib/utils";

type Tag = "div" | "section" | "article" | "aside" | "ul" | "li";

/**
 * A surface that groups things: rounded, bordered. `size` adds padding (sm, default, lg); with none the content sets its own, as a
 * list or table that runs edge to edge does. `tone` picks the ground: the card color (default), the page color for a well set into
 * another card (inset), an outline only for a place that waits to be filled (dashed), or a tint for what needs care
 * (warning), went well (success) or went wrong (error), as the state colors do. `as` picks the element when it is a
 * region, an article or a list.
 */
function Card({
  as: Tag = "div",
  size,
  tone = "default",
  className,
  ...props
}: React.ComponentProps<"div"> & { as?: Tag; size?: "sm" | "default" | "lg"; tone?: "default" | "inset" | "dashed" | "warning" | "success" | "error" }) {
  const El = Tag as React.ElementType;
  return (
    <El
      data-slot="card"
      data-size={size}
      data-tone={tone}
      className={cn(
        "rounded-xl border",
        tone === "default" && "bg-card text-card-foreground",
        tone === "inset" && "bg-background text-card-foreground",
        tone === "dashed" && "border-dashed",
        tone === "warning" && "border-state-waiting/50 bg-state-waiting/8",
        tone === "success" && "border-state-busy/35 bg-state-busy/6",
        tone === "error" && "border-state-error/40 bg-state-error/8",
        "data-[size=default]:p-3 data-[size=lg]:p-4 data-[size=sm]:p-2.5",
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-title" className={cn("text-sm leading-snug font-medium", className)} {...props} />;
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-description" className={cn("text-xs text-muted-foreground", className)} {...props} />;
}

export { Card, CardTitle, CardDescription };
