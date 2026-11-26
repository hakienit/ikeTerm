import { useEffect, useState } from "react";
import { CloudCog, GitBranch, MessageSquareText, Sparkles, TerminalSquare } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { tr } from "@/lib/i18n";

export type JumpTab = { id: string; label: string; agent: boolean };
export type JumpHit = { tabId: string; snippet: string };
export type JumpWorktree = { key: string; label: string; open: () => void };
/** A background session no tab shows: choosing it opens a tab attached to it. */
export type JumpSession = { key: string; label: string; openable: boolean; open: () => void };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tabs: JumpTab[];
  worktrees: JumpWorktree[];
  sessions: JumpSession[];
  onTab: (id: string) => void;
  /** Messages of the open Claude sessions that contain the query. */
  onSearch: (query: string) => Promise<JumpHit[]>;
};

/** Global jump, as Cmd+J in Orca: one search over every tab and worktree. */
export function JumpDialog({ open, onOpenChange, tabs, worktrees, sessions, onTab, onSearch }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<JumpHit[]>([]);
  // Wait for a pause in typing, and drop an answer that a newer query has outdated.
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () =>
        onSearch(query).then(
          (h) => !stale && setHits(h),
          () => !stale && setHits([]),
        ),
      300,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);
  const done = (fn: () => void) => () => {
    fn();
    onOpenChange(false);
  };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={tr("Chuyển nhanh")} description={tr("Tìm tab, worktree hoặc nội dung phiên Claude.")}>
      <CommandInput value={query} onValueChange={setQuery} placeholder={tr("Tìm tab, worktree hoặc nội dung phiên…")} />
      <CommandList>
        <CommandEmpty>{tr("Không có kết quả.")}</CommandEmpty>
        <CommandGroup heading="Tab">
          {tabs.map((t) => (
            <CommandItem key={t.id} value={`tab ${t.label} ${t.id}`} onSelect={done(() => onTab(t.id))}>
              {t.agent ? <Sparkles /> : <TerminalSquare />}
              {t.label}
            </CommandItem>
          ))}
        </CommandGroup>
        {hits.length > 0 && (
          <CommandGroup heading={tr("Nội dung phiên")}>
            {hits.map((h) => (
              // The query is part of the value so the list filter keeps the hit.
              <CommandItem key={h.tabId} value={`hit ${h.tabId} ${query}`} onSelect={done(() => onTab(h.tabId))}>
                <MessageSquareText />
                <span className="min-w-0 flex-1 truncate">{h.snippet}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {sessions.length > 0 && (
          <CommandGroup heading={tr("Phiên nền")}>
            {sessions.map((b) => (
              <CommandItem key={b.key} value={`session ${b.label} ${b.key}`} disabled={!b.openable} onSelect={done(b.open)}>
                <CloudCog />
                <span className="min-w-0 flex-1 truncate">{b.label}</span>
                <span className="text-(length:--text-caption) text-muted-foreground">{tr("Mở trong tab")}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Worktree">
          {worktrees.map((w) => (
            <CommandItem key={w.key} value={`worktree ${w.label} ${w.key}`} onSelect={done(w.open)}>
              <GitBranch />
              {w.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
