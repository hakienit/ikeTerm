import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emptyFramework, mergeSeed, type Framework } from "@/lib/framework";
import { SEED_ROLES, SEED_WORKFLOWS } from "@/lib/frameworkSeed";

const seed = { roles: SEED_ROLES, workflows: SEED_WORKFLOWS };

/** A saved file with the right shape, else null (damaged or from a future version: start from the shipped set). */
function parse(text: string | null): Framework | null {
  try {
    const v = JSON.parse(text ?? "") as Partial<Framework>;
    return v.version === 1 && Array.isArray(v.roles) && Array.isArray(v.workflows) && Array.isArray(v.bindings) ? (v as Framework) : null;
  } catch {
    return null;
  }
}

/**
 * ikeTerm's framework: roles, workflows and bindings, kept in ikeTerm's data folder. The first run starts from the
 * shipped set; later runs keep exactly what the user has, a deleted built-in included, until `restore` is asked.
 */
export function useFramework(): { fw: Framework; ready: boolean; save: (next: Framework) => Promise<void>; restore: () => Promise<void> } {
  const [fw, setFw] = useState<Framework>(() => mergeSeed(emptyFramework(), seed));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    invoke<string | null>("framework_load")
      .then((text) => setFw(parse(text) ?? mergeSeed(emptyFramework(), seed)))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  const save = useCallback(async (next: Framework) => {
    await invoke("framework_save", { json: JSON.stringify(next, null, 2) });
    setFw(next);
  }, []);
  const restore = useCallback(async () => {
    const next = mergeSeed(fw, seed);
    await save(next);
  }, [fw, save]);
  return { fw, ready, save, restore };
}
