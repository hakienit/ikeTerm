import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GateRule } from "@/lib/gates";

/** The user's gate rules, kept in ikeTerm's data folder. Saving replaces the whole list. */
export function useGateRules(): { rules: GateRule[]; save: (next: GateRule[]) => Promise<void> } {
  const [rules, setRules] = useState<GateRule[]>([]);
  useEffect(() => {
    invoke<string | null>("gates_load")
      .then((text) => {
        const list = text ? (JSON.parse(text) as unknown) : [];
        setRules(Array.isArray(list) ? (list as GateRule[]) : []);
      })
      .catch(() => setRules([]));
  }, []);
  const save = useCallback(async (next: GateRule[]) => {
    await invoke("gates_save", { json: JSON.stringify(next, null, 2) });
    setRules(next);
  }, []);
  return { rules, save };
}
