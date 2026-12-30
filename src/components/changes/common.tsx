/** What the Changes panel's parts share: colours of a status, a change mark and a token, file icons, the diff body. */
import { parseDiff, type DiffLine } from "@/lib/review";
import { fileType, folderStyle, type FileType, type Mark } from "@/lib/sources";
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

/** Small pictures drawn inside the page in place of a label, as lucide paths in a 24-unit box. */
const GLYPH: Record<NonNullable<FileType["glyph"]>, React.ReactNode> = {
  image: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m21 16-4.5-4.5L7 19" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.8 12.2 8.7-8.7M16.5 6.5l2.5 2.5M14 9l2 2" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  git: (
    <>
      <circle cx="7" cy="6" r="2.4" />
      <circle cx="7" cy="18" r="2.4" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M7 8.4v7.2M17 11.4c0 3-4 3-8.6 5" />
    </>
  ),
};

/** A page whose lower half is a tag in `color` carrying `label`, as an SVG data URL. Drawn as a background image, so the
 * label is not text: it never joins the file name read by a screen reader or copied with it. */
const tagged = (label: string, color: string) => {
  const long = label.length > 2;
  const esc = label.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M5 11V4a2 2 0 0 1 2-2h7.5L19 6.5V11"/><path d="M14 2v4a1 1 0 0 0 1 1h4"/>` +
    `<rect x="0.5" y="11" width="23" height="12" rx="2.5" fill="${color}" stroke="none"/>` +
    `<text x="12" y="20.6" text-anchor="middle" fill="#0b0d10" stroke="none" font-size="${long ? 8.6 : 10.5}" font-weight="800" ` +
    `font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" letter-spacing="${long ? -0.4 : -0.2}">${esc}</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

/** ikeTerm's file icon: one page outline for every file, its lower half a tag in the language's colour with a short label,
 * or a glyph in place of the tag. Sized for rows of text: the label stays readable at 16 px. */
export function FileIcon({ name, className }: { name: string; className?: string }) {
  const type = fileType(name);
  if (!type.glyph)
    return (
      <span
        aria-hidden
        data-file-icon={type.label}
        className={cn("inline-block size-4 shrink-0 bg-contain bg-center bg-no-repeat", className)}
        style={{ backgroundImage: tagged(type.label, type.color) }}
      />
    );
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      data-file-icon={type.glyph}
      className={cn("size-4 shrink-0", className)}
      style={{ color: type.color }}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5Z" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
      <svg x="6" y="10" width="12" height="12" viewBox="0 0 24 24" strokeWidth={2.8}>
        {GLYPH[type.glyph]}
      </svg>
    </svg>
  );
}

/** A folder, open or closed, in its colour; build output and vendored code are dim. */
export function FolderIcon({ name, open, className }: { name: string; open: boolean; className?: string }) {
  const { color, dim } = folderStyle(name);
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      data-folder-icon={open ? "open" : "closed"}
      className={cn("size-4 shrink-0", dim && "opacity-45", className)}
      style={{ color }}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {open ? (
        <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
      ) : (
        <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      )}
    </svg>
  );
}

export const WRAP_KEY = "iketerm.sourceWrap";

export const MODE_KEY = "iketerm.changesMode";

/** Text of the open file with what changed at each line, or why it cannot be shown. */
/** `refused`: why git gave no change marks. */
export type Source = { file: string; text: string | null; error: string | null; marks: Map<number, Mark>; allNew: boolean; refused: string | null };

export type Props = {
  path: string | null;
  /** Repo that owns `path`, and its worktrees. A changed file can be applied to any other live one. */
  repo: string | null;
  worktrees: Worktree[];
  /** The Claude tab that runs in this worktree, if any. Review comments go there. */
  target: { label: string } | null;
  /** Pastes the text into the target tab. Never presses Enter. */
  onSend: (text: string) => void;
  /** Pastes a prompt into the worktree's Claude tab, or opens one there and pastes it once Claude is up. Never presses Enter. */
  onAskClaude: (text: string) => void;
  onClose: () => void;
  /** Why ikeTerm does not fetch `path` by itself, from its status. */
  noFetch?: string;
  /** From the status of `path`: git did not answer for it in time, and a refresh by hand is offered. */
  late?: true;
};

/** The diff from its first hunk. The header lines before it (`diff --git`, `index`, `---`, `+++`) say nothing the file list does not. */
export function diffBody(diff: string): DiffLine[] {
  const lines = parseDiff(diff);
  const start = lines.findIndex((l) => l.text.startsWith("@@"));
  return start < 0 ? lines.filter((l) => l.text.startsWith("Binary files")) : lines.slice(start);
}
