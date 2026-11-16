/** How worried to be about memory: the whole Mac running short, or ikeTerm's tabs taking more than half of it. */
export type MemoryLevel = "ok" | "warn" | "danger";

/** `tabsBytes`: memory of every tab's process tree (agents, subagents, background commands, dev servers). */
export function memoryLevel(tabsBytes: number, totalBytes: number, freePercent: number): MemoryLevel {
  if (freePercent < 10) return "danger";
  if (freePercent < 20 || tabsBytes > totalBytes / 2) return "warn";
  return "ok";
}

export const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
