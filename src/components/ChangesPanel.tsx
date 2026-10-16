import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import type { Change } from "@/types";

const COLOR: Record<string, string> = { M: "text-amber-500", A: "text-green-500", D: "text-red-500", R: "text-blue-400", U: "text-red-500", "?": "text-muted-foreground" };

/** Changed files of one worktree and a read-only diff of the selected file, as in Orca's source control panel. */
export function ChangesPanel({ path, onClose }: { path: string | null; onClose: () => void }) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);

  const current = changes?.find((c) => c.path === file);
  // Reload the list every 3 s while the panel is open. The open diff reloads with it.
  usePoll(
    async () => {
      if (!path) return null;
      const list = await invoke<Change[]>("worktree_changes", { path });
      const open = list.find((c) => c.path === file);
      const text = open ? await invoke<string>("file_diff", { path, file: open.path, untracked: open.status === "?" }) : null;
      return { list, text };
    },
    ({ list, text }) => {
      setChanges(list);
      setDiff(text);
      setError(null);
    },
    [path, file],
  );
  // A file that left the list (committed or reverted) closes its diff.
  if (file && changes && !current) setFile(null);

  return (
    <aside className="flex min-h-0 w-96 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground">
      <div data-tauri-drag-region className="flex h-10 shrink-0 items-center justify-between border-b px-3">
        <span className="truncate text-sm font-medium" title={path ?? undefined}>
          Thay đổi{path ? ` · ${basename(path)}` : ""}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label="Đóng panel thay đổi" onClick={onClose}>
          <X />
        </Button>
      </div>
      {error && <p className="px-3 py-2 text-xs text-destructive">{error}</p>}
      {!path && <p className="px-3 py-2 text-xs text-muted-foreground">Chọn một tab trong repo.</p>}
      {path && changes?.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Không có thay đổi.</p>}
      <ScrollArea className={cn("min-h-0", diff === null ? "flex-1" : "max-h-48 shrink-0")}>
        <ul className="flex flex-col px-2 py-1">
          {changes?.map((c) => (
            <li key={c.path}>
              <button
                type="button"
                title={c.path}
                aria-label={c.path}
                aria-pressed={c.path === file}
                onClick={() => setFile(c.path === file ? null : c.path)}
                className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-sidebar-accent", c.path === file && "bg-sidebar-accent")}
              >
                <span className={cn("w-3 shrink-0 font-mono", COLOR[c.status])}>{c.status}</span>
                <span className="min-w-0 flex-1 truncate">
                  {basename(c.path)}
                  <span className="ml-2 text-muted-foreground">{c.path.slice(0, c.path.length - basename(c.path).length)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </ScrollArea>
      {diff !== null && (
        <pre aria-label={`Diff ${file}`} className="min-h-0 flex-1 overflow-auto border-t p-2 font-mono text-[11px] leading-snug">
          {diff === "" ? "(không có diff, có thể là file nhị phân)" : diff.split("\n").map((line, i) => (
            <div key={i} className={cn("whitespace-pre", line.startsWith("+") && !line.startsWith("+++") && "bg-green-500/15 text-green-400", line.startsWith("-") && !line.startsWith("---") && "bg-red-500/15 text-red-400", line.startsWith("@@") && "text-blue-400")}>
              {line || " "}
            </div>
          ))}
        </pre>
      )}
    </aside>
  );
}
