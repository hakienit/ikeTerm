import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";

/** Same options as `ask` from @tauri-apps/plugin-dialog, so call sites keep their shape. */
export type ConfirmOptions = { title?: string; kind?: "info" | "warning" | "error"; okLabel?: string; cancelLabel?: string };

type Pending = ConfirmOptions & { message: string; resolve: (ok: boolean) => void };

// ponytail: one dialog at a time; a second request while one is open answers the first with "cancel".
let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());

/** In-app replacement for the native `ask`: resolves true on OK, false on cancel, Esc or a click outside. */
export function confirmDialog(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...options, message, resolve };
    emit();
  });
}

function answer(ok: boolean) {
  pending?.resolve(ok);
  pending = null;
  emit();
}

/** Render once at the app root. The cancel button comes first, so it takes focus: Enter never confirms by accident. */
export function ConfirmHost() {
  const p = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => pending,
  );
  return (
    <Dialog open={!!p} onOpenChange={(open) => !open && answer(false)}>
      {p && (
        <DialogContent showCloseButton={false} data-confirm>
          <DialogHeader>
            <DialogTitle>{p.title ?? "ikeTerm"}</DialogTitle>
            <DialogDescription className="break-words whitespace-pre-line">{p.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => answer(false)}>
              {p.cancelLabel ?? tr("Hủy")}
            </Button>
            <Button variant={p.kind === "warning" || p.kind === "error" ? "destructive" : "default"} onClick={() => answer(true)}>
              {p.okLabel ?? "OK"}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
