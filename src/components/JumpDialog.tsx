import { GitBranch, Sparkles, TerminalSquare } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

export type JumpTab = { id: string; label: string; agent: boolean };
export type JumpWorktree = { key: string; label: string; open: () => void };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tabs: JumpTab[];
  worktrees: JumpWorktree[];
  onTab: (id: string) => void;
};

/** Global jump, as Cmd+J in Orca: one search over every tab and worktree. */
export function JumpDialog({ open, onOpenChange, tabs, worktrees, onTab }: Props) {
  const done = (fn: () => void) => () => {
    fn();
    onOpenChange(false);
  };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Chuyển nhanh" description="Tìm tab hoặc worktree.">
      <CommandInput placeholder="Tìm tab hoặc worktree…" />
      <CommandList>
        <CommandEmpty>Không có kết quả.</CommandEmpty>
        <CommandGroup heading="Tab">
          {tabs.map((t) => (
            <CommandItem key={t.id} value={`tab ${t.label} ${t.id}`} onSelect={done(() => onTab(t.id))}>
              {t.agent ? <Sparkles /> : <TerminalSquare />}
              {t.label}
            </CommandItem>
          ))}
        </CommandGroup>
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
