import { TextQuote } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import type { Snippet } from "@/types";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; snippets: Snippet[]; onPick: (snippet: Snippet) => void };

/** Saved prompts from config.json. Picking one types it into the active tab, without Enter. */
export function SnippetDialog({ open, onOpenChange, snippets, onPick }: Props) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Prompt đã lưu" description="Chọn một prompt để gõ vào tab đang chọn.">
      <CommandInput placeholder="Tìm prompt…" />
      <CommandList>
        <CommandEmpty>{snippets.length === 0 ? 'Chưa có prompt nào. Thêm "snippets" vào ~/.iketerm/config.json.' : "Không có kết quả."}</CommandEmpty>
        <CommandGroup>
          {snippets.map((s) => (
            <CommandItem
              key={s.name}
              value={`${s.name} ${s.text}`}
              onSelect={() => {
                onPick(s);
                onOpenChange(false);
              }}
            >
              <TextQuote />
              <span className="shrink-0">{s.name}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{s.text}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
