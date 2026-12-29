import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LOCAL_HOST } from "@/lib/workflows";
import type { SecretStoreState, StoreView } from "@/lib/secretStore";

/** Asks a host where it keeps its tokens (`secrets.store`). `retry` makes the app and the host ask the store again; `inFile` sets the switch.
 * `null`: the host has no `secrets` capability (a host of the previous release). Rejects when the host cannot be asked. */
export const secretStore = (hostId: string, opts: { retry?: boolean; inFile?: boolean } = {}) =>
  invoke<SecretStoreState | null>("secret_store", { ...(hostId === LOCAL_HOST ? {} : { hostId }), retry: opts.retry, inFile: opts.inFile });

/** The state of one host's token store, read once when the host changes. Actions replace it with the host's answer. */
export function useSecretStore(hostId: string = LOCAL_HOST) {
  const [view, setView] = useState<StoreView>({ phase: "loading" });
  const [busy, setBusy] = useState(false);
  /** Why the last action was refused (the switch on a working store, a host that did not answer). */
  const [actionError, setActionError] = useState<string | null>(null);
  const read = useCallback(
    (live: () => boolean) => {
      setView({ phase: "loading" });
      setActionError(null);
      secretStore(hostId).then(
        (state) => live() && setView({ phase: "ready", state }),
        (e) => live() && setView({ phase: "error", error: String(e) }),
      );
    },
    [hostId],
  );
  useEffect(() => {
    let alive = true;
    read(() => alive);
    return () => void (alive = false);
  }, [read]);
  async function act(opts: { retry?: boolean; inFile?: boolean }) {
    setBusy(true);
    setActionError(null);
    try {
      setView({ phase: "ready", state: await secretStore(hostId, opts) });
    } catch (e) {
      setActionError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    /** The sentences name "host này" for another machine, "máy này" for this one. */
    remote: hostId !== LOCAL_HOST,
    view,
    state: view.phase === "ready" ? view.state : undefined,
    busy,
    actionError,
    reload: () => read(() => true),
    retry: () => act({ retry: true }),
    setInFile: (on: boolean) => act({ inFile: on }),
  };
}

export type SecretStore = ReturnType<typeof useSecretStore>;
