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

/** `userns` with the sandbox on: an agent's Bash does not run at all, so nothing says what it could read or change there. */
export const bashRefused = (s: { off: boolean; missing?: string | null } | null | undefined): boolean => !!s && !s.off && s.missing === "userns";

/**
 * What the warning of a host adds (IKE-452), for the state `sandbox_get` answered; null: a host without a sandbox. `say`: agent runs start
 * unfenced, so it says what that means. `refusesBash`: `userns`, where an agent's commands do not run at all, so neither that sentence nor the
 * one about gates holds. `offer`: the host has the "fenced runs only" choice, so the warning can turn it on.
 */
export function openRuns(s: { off: boolean; missing?: string | null; onlyFenced?: boolean } | null): {
  say: boolean;
  refusesBash: boolean;
  offer: boolean;
} {
  const refusesBash = bashRefused(s) && !s!.onlyFenced;
  const say = !s || (!s.onlyFenced && (s.off || (!!s.missing && !refusesBash)));
  // no button when the owner turned the sandbox off: it would refuse every run, and the way back is the Sandbox switch
  return { say, refusesBash, offer: !!s && !s.off && s.onlyFenced === false && (say || refusesBash) };
}
