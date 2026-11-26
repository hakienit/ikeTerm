/** What the Changes panel's parts share: colours of a status, a change mark and a token, file icons, the diff body. */
import { FileCode, FileCog, FileImage, FileJson, FileText, FileTerminal, Globe, Palette } from "lucide-react";
import { parseDiff, type DiffLine } from "@/lib/review";
import { fileType, type FileType, type Mark } from "@/lib/sources";
import { cn } from "@/lib/utils";
import type { Worktree } from "@/types";

export const COLOR: Record<string, string> = {
  M: "text-state-waiting",
  A: "text-state-busy",
  D: "text-state-error",
  R: "text-state-shell",
  U: "text-state-error",
  "?": "text-muted-foreground",
};

export const MARK: Record<Mark, string> = {
  add: "shadow-[inset_3px_0_0_var(--color-state-busy)]",
  mod: "shadow-[inset_3px_0_0_var(--color-state-shell)]",
  del: "shadow-[inset_6px_2px_0_-1px_var(--color-state-error)]",
};

// The code colors in index.css (One Dark, the usual IDE dark palette).
export const TOKEN: Record<string, string> = {
  com: "text-(--code-comment) italic",
  str: "text-(--code-string)",
  kw: "text-(--code-keyword)",
  num: "text-(--code-number)",
  fn: "text-(--code-function)",
  type: "text-(--code-type)",
  head: "font-semibold text-(--code-heading)",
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
