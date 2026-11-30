import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emptyFramework, isFramework, mergeSeed, type Framework } from "@/lib/framework";
import { SEED_ROLES, SEED_WORKFLOWS } from "@/lib/frameworkSeed";

const seed = { roles: SEED_ROLES, workflows: SEED_WORKFLOWS };

/** A saved file with the right shape, else null (damaged or from a future version: start from the shipped set). */
function parse(text: string | null): Framework | null {
  try {
    const v: unknown = JSON.parse(text ?? "");
    return isFramework(v) ? v : null;
  } catch {
    return null;
  }
}

/** A file that could not be read and was set aside (its copy's path), or why it could not be set aside. */
type Broken = { copy: string } | { error: string };

/**
 * Read once per app (not per mount: StrictMode mounts twice). A damaged file is renamed aside before anything can be
 * written over it; if that fails, saving stays off so the user's file is never lost.
 */
let loaded: Promise<{ fw: Framework; broken: Broken | null }> | null = null;
const load = () =>
  (loaded ??= invoke<string | null>("framework_load").then(
    async (text) => {
      const fw = parse(text);
      if (fw) return { fw, broken: null };
      const shipped = mergeSeed(emptyFramework(), seed);
      if (text === null) return { fw: shipped, broken: null };
      const broken = await invoke<string>("framework_set_aside").then(
        (copy) => ({ copy }),
        (e) => ({ error: String(e) }),
      );
      return { fw: shipped, broken };
    },
    (e) => ({ fw: mergeSeed(emptyFramework(), seed), broken: { error: String(e) } }),
  ));

/** The framework as last saved; every save builds on it, one after another, so two quick saves both land. */
let latest: Framework | null = null;
let queue: Promise<unknown> = Promise.resolve();

/**
 * ikeTerm's framework: roles, workflows and bindings, kept in ikeTerm's data folder. The first run starts from the
 * shipped set; later runs keep exactly what the user has, a deleted built-in included, until `restore` is asked.
 * `save` takes a change, not a whole framework: it is applied to the newest framework once the file has been read.
 */
export function useFramework(): {
  fw: Framework;
  ready: boolean;
  broken: Broken | null;
  save: (change: (fw: Framework) => Framework) => Promise<void>;
  /** Adds back the shipped items the user deleted; resolves with how many. */
  restore: () => Promise<number>;
} {
  const [fw, setFw] = useState<Framework>(() => latest ?? mergeSeed(emptyFramework(), seed));
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState<Broken | null>(null);
  useEffect(() => {
    void load().then((r) => {
      latest ??= r.fw;
      setFw(latest);
      setBroken(r.broken);
      setReady(true);
    });
  }, []);
  const save = useCallback((change: (fw: Framework) => Framework) => {
    const run = queue.then(async () => {
      const r = await load();
      if (r.broken && "error" in r.broken) throw new Error(r.broken.error);
      const next = change(latest ?? r.fw);
      await invoke("framework_save", { json: JSON.stringify(next, null, 2) });
      latest = next;
      setFw(next);
    });
    queue = run.catch(() => {});
    return run;
  }, []);
  const restore = useCallback(async () => {
    let added = 0;
    await save((cur) => {
      const next = mergeSeed(cur, seed);
      added = next.roles.length + next.workflows.length - cur.roles.length - cur.workflows.length;
      return next;
    });
    return added;
  }, [save]);
  return { fw, ready, broken, save, restore };
}
