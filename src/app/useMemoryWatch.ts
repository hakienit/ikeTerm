import { useEffect, useRef } from "react";
import { tr } from "@/lib/i18n";
import { gb, memoryLevel, type MemoryLevel } from "@/lib/memory";
import { notifyDone, notifyOn } from "@/lib/notify";
import { useSystemMemory } from "@/lib/tracking";
import type { TabUsage } from "@/types";

export type MemoryWatch = ReturnType<typeof useMemoryWatch>;

/** Memory of every tab's process tree against the machine's: warns before the machine starts to swap and stall. */
export function useMemoryWatch(usage: Record<string, TabUsage>) {
  const system = useSystemMemory();
  const tabsBytes = Object.values(usage).reduce((n, u) => n + u.rssKb * 1024, 0);
  const memLevel = system ? memoryLevel(tabsBytes, system.totalBytes, system.freePercent) : "ok";
  const lastMemLevel = useRef<MemoryLevel>("ok");
  useEffect(() => {
    if (memLevel !== "ok" && lastMemLevel.current === "ok" && notifyOn("waiting"))
      notifyDone(
        tr("Máy sắp hết RAM: các tab ikeTerm dùng {used}, máy còn {free}% trống. Đóng bớt tab hoặc lệnh nền.", {
          used: gb(tabsBytes),
          free: system?.freePercent ?? 0,
        }),
      ).catch(console.error);
    lastMemLevel.current = memLevel;
  }, [memLevel]);
  return { system, tabsBytes, memLevel };
}
