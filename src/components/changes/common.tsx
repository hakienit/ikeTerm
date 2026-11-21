/** What the Changes panel's parts share: colours of a status, a change mark and a token, file icons, the diff body. */
import { FileCode, FileCog, FileImage, FileJson, FileText, FileTerminal, Globe, Palette } from "lucide-react";
import { parseDiff, type DiffLine } from "@/lib/review";
import { fileType, type FileType, type Mark } from "@/lib/sources";
import { cn } from "@/lib/utils";
import type { Worktree } from "@/types";

export const COLOR: Record<string, string> = {
  M: "text-amber-500",
  A: "text-green-500",
  D: "text-red-500",
  R: "text-blue-400",
  U: "text-red-500",
  "?": "text-muted-foreground",
};

export const MARK: Record<Mark, string> = {
  add: "shadow-[inset_3px_0_0_var(--color-green-500)]",
  mod: "shadow-[inset_3px_0_0_var(--color-blue-400)]",
  del: "shadow-[inset_6px_2px_0_-1px_var(--color-red-500)]",
};

// One Dark colours, the usual IDE dark palette.
export const TOKEN: Record<string, string> = {
  com: "text-[#7f848e] italic",
  str: "text-[#98c379]",
  kw: "text-[#c678dd]",
  num: "text-[#d19a66]",
  fn: "text-[#61afef]",
  type: "text-[#e5c07b]",
  head: "font-semibold text-[#e06c75]",
};

export const ICON: Record<FileType["icon"], typeof FileCode> = {
  code: FileCode,
  json: FileJson,
  text: FileText,
  image: FileImage,
  config: FileCog,
  shell: FileTerminal,
  style: Palette,
  web: Globe,
};

/** Icon of a file in its language colour. */
export function FileIcon({ name, className }: { name: string; className?: string }) {
  const type = fileType(name);
  const Icon = ICON[type.icon];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", className)} style={{ color: type.color }} />;
}

export const WRAP_KEY = "iketerm.sourceWrap";

export const MODE_KEY = "iketerm.changesMode";

/** Text of the open file with what changed at each line, or why it cannot be shown. */
export type Source = { file: string; text: string | null; error: string | null; marks: Map<number, Mark>; allNew: boolean };

export type Props = {
  path: string | null;
  /** Repo that owns `path`, and its worktrees. A changed file can be applied to any other live one. */
  repo: string | null;
  worktrees: Worktree[];
  /** The Claude tab that runs in this worktree, if any. Review comments go there. */
  target: { label: string } | null;
  /** Pastes the text into the target tab. Never presses Enter. */
  onSend: (text: string) => void;
  onClose: () => void;
};

/** The diff from its first hunk. The header lines before it (`diff --git`, `index`, `---`, `+++`) say nothing the file list does not. */
export function diffBody(diff: string): DiffLine[] {
  const lines = parseDiff(diff);
  const start = lines.findIndex((l) => l.text.startsWith("@@"));
  return start < 0 ? lines.filter((l) => l.text.startsWith("Binary files")) : lines.slice(start);
}
