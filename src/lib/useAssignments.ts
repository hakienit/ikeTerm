import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emptyAssign, parseAssign, type AssignStore } from "@/lib/assign";

/** What was given to agents, kept in ikeTerm's data folder. Each change builds on the latest copy and saves the whole file. */
export function useAssignments(): { store: AssignStore; update: (change: (s: AssignStore) => AssignStore) => Promise<void>; peek: () => AssignStore } {
  const [store, setStore] = useState<AssignStore>(emptyAssign);
  const latest = useRef(store);
  useEffect(() => {
    invoke<string | null>("assign_load")
      .then((text) => {
        latest.current = parseAssign(text) ?? emptyAssign();
        setStore(latest.current);
      })
      .catch(() => {});
  }, []);
  const update = useCallback(async (change: (s: AssignStore) => AssignStore) => {
    latest.current = change(latest.current);
    setStore(latest.current);
    await invoke("assign_save", { json: JSON.stringify(latest.current, null, 2) });
  }, []);
  /** The latest store, before a render has seen it: two issues of one Monitor run are checked one after the other. */
  const peek = useCallback(() => latest.current, []);
  return { store, update, peek };
}
