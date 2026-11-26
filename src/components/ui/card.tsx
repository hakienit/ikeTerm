import * as React from "react";
import { cn } from "@/lib/utils";

type Tag = "div" | "section" | "article" | "aside";

/**
 * A surface that groups things: rounded, bordered, on the card color. `size` adds padding (sm, default, lg); with none the
 * content sets its own, as a list or table that runs edge to edge does. `as` picks the element when it is a region or an article.
 */
function Card({ as: Tag = "div", size, className, ...props }: React.ComponentProps<"div"> & { as?: Tag; size?: "sm" | "default" | "lg" }) {
  return (
    <Tag
      data-slot="card"
      data-size={size}
      className={cn("rounded-xl border bg-card text-card-foreground data-[size=default]:p-3 data-[size=lg]:p-4 data-[size=sm]:p-2.5", className)}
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
