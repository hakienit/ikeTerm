import { createContext, useContext, useEffect, useId, useMemo, useRef } from "react";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";

/**
 * Unsaved drafts in Settings (a role, a workflow, a gate rule being edited) and the one question every way of leaving
 * one asks: Back, Esc, another section or part, another item in a list.
 */
type Guard = { set: (key: string, name: string | null) => void; confirm: () => Promise<boolean> };

const Ctx = createContext<Guard>({ set: () => {}, confirm: async () => true });

export function useDraftGuardRoot(): Guard {
  const drafts = useRef(new Map<string, string>());
  return useMemo(
    () => ({
      set: (key, name) => (name === null ? drafts.current.delete(key) : drafts.current.set(key, name)),
      confirm: async () => {
        const name = [...drafts.current.values()][0];
        if (name === undefined) return true;
        const ok = await confirmDialog(tr("Bỏ thay đổi chưa lưu của {name}?", { name }), { title: tr("Cài đặt"), kind: "warning" });
        if (ok) drafts.current.clear();
        return ok;
      },
    }),
    [],
  );
}

export const DraftGuardProvider = Ctx.Provider;

/** Asks before a draft is dropped; resolves true when there is none or the user lets it go. */
export const useConfirmLeave = () => useContext(Ctx).confirm;

/** Reports this editor's draft while it has unsaved changes. */
export function useDraft(dirty: boolean, name: string) {
  const { set } = useContext(Ctx);
  const key = useId();
  useEffect(() => {
    set(key, dirty ? name : null);
    return () => set(key, null);
  }, [set, key, dirty, name]);
}
