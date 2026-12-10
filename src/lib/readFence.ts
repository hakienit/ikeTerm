/** Settings › Agent, the folders a fenced run may read (IKE-274). Pure: the host does the real checking; this only shapes the box. */

/** One folder per line: trimmed, blank lines dropped, a repeated line kept once. */
export function folderLines(text: string): string[] {
  return [
    ...new Set(
      text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}

/** True when the box holds what the host has saved, so there is nothing to save. */
export const sameFolders = (lines: string[], saved: string[]) => lines.join("\n") === saved.join("\n");

/** What Bash does about the home folder: "fenced" (the fence limits it), "open" (no fence: only Claude's Read and Edit tools are limited),
 * "windows" (open, and the Read block is not yet verified there). */
export function homeFence(unfenced: boolean, missing?: string | null): "fenced" | "open" | "windows" {
  if (!unfenced) return "fenced";
  return missing === "windows" ? "windows" : "open";
}
