import * as React from "react";
import { cn } from "@/lib/utils";

/** A small surface that floats above the app and is not a dialog or a menu: a toast, a banner, a ghost that follows a drag. */
function Floating({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="floating" className={cn("rounded-lg border bg-popover text-popover-foreground shadow-lg", className)} {...props} />;
}

export { Floating };
