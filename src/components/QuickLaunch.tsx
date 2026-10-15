import { FolderGit2, Inbox, Sparkles, TerminalSquare } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { basename } from "@/components/Sidebar";
import type { Preset } from "@/types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  presets: Preset[];
  repos: string[];
  onLaunch: (preset: Preset, repo: string | null) => void;
};

/** Quick Launch, as in SpaceVibe Deck: pick a repo, then a tab type, in one list. */
export function QuickLaunch({ open, onOpenChange, presets, repos, onLaunch }: Props) {
  const targets: { repo: string | null; label: string }[] = [
    ...repos.map((path) => ({ repo: path, label: basename(path) })),
    { repo: null, label: "Không thuộc repo" },
  ];
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Mở tab mới"
      description="Chọn repo và loại tab."
    >
      <CommandInput placeholder="Tìm repo hoặc loại tab…" />
      <CommandList>
        <CommandEmpty>Không có kết quả.</CommandEmpty>
        {targets.map((target) => (
          <CommandGroup key={target.repo ?? "none"} heading={target.label}>
            {presets.map((preset) => (
              <CommandItem
                key={preset.name}
                value={`${target.label} ${preset.name}`}
                onSelect={() => {
                  onLaunch(preset, target.repo);
                  onOpenChange(false);
                }}
              >
                {preset.command.length === 0 ? <TerminalSquare /> : <Sparkles />}
                {preset.name}
                {target.repo ? <FolderGit2 className="ml-auto" /> : <Inbox className="ml-auto" />}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
