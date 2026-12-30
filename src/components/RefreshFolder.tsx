import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { refreshFolder, useGitRefresh } from "@/lib/useGitRefresh";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";

/**
 * Beside the sentence of a folder git did not answer for in time: reads it with no time limit. Off and turning while that runs; off by
 * `aria-disabled`, so the keyboard stays on it (`refreshFolder` starts no second one).
 */
export function RefreshFolder({ path, className }: { path: string; className?: string }) {
  const running = !!useGitRefresh().folders[path]?.running;
  const name = tr("Làm mới {name}", { name: basename(path) });
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn("aria-disabled:cursor-not-allowed aria-disabled:opacity-50", className)}
      aria-label={name}
      title={name}
      aria-disabled={running}
      onClick={() => refreshFolder(path)}
    >
      <RefreshCw className={cn(running && "animate-spin motion-reduce:animate-none")} />
    </Button>
  );
}
