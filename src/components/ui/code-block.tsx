import * as React from "react";
import { cn } from "@/lib/utils";

/** Text that keeps its line breaks and may be long: a prompt, a command, a log. Scrolls past its max height; set one with `max-h-*`. */
function CodeBlock({ className, ...props }: React.ComponentProps<"pre">) {
  return (
    <pre
      data-slot="code-block"
      className={cn("overflow-auto rounded-lg border bg-background p-2.5 font-mono text-xs whitespace-pre-wrap", className)}
      {...props}
    />
  );
}

export { CodeBlock };
