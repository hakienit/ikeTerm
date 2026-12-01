import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { linearSecret } from "@/lib/linear";

const EVENT = "iketerm-linear";
/** Tells every `useLinearKey` that the key was saved or removed in Settings. */
export const linearKeyChanged = () => window.dispatchEvent(new Event(EVENT));

/** Whether a Linear key is saved in the keychain; null until it is known. The key itself never leaves Rust. */
export function useLinearKey(): boolean | null {
  const [saved, setSaved] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () =>
      invoke<boolean>("secret_exists", { name: linearSecret }).then(
        (ok) => setSaved(ok),
        () => setSaved(false),
      );
    read();
    window.addEventListener(EVENT, read);
    return () => window.removeEventListener(EVENT, read);
  }, []);
  return saved;
}
