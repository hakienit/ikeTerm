import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";

/** Shared corner for every toast, so two errors stack instead of covering each other. */
function corner(): HTMLElement {
  let el = document.getElementById("toasts");
  if (!el) {
    el = document.createElement("div");
    el.id = "toasts";
    el.className = "pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(420px,calc(100vw-32px))] flex-col items-stretch gap-2";
    document.body.append(el);
  }
  return el;
}

/** An error in the bottom-right corner. It stays until closed, so a long git message can be read; it never pushes the layout. */
export function ErrorToast({ message, onClose }: { message: string | null; onClose: () => void }) {
  if (!message) return null;
  return createPortal(
    <Alert variant="destructive" className="pointer-events-auto flex items-start gap-2 pr-1.5 shadow-lg">
      <AlertDescription className="max-h-48 flex-1 overflow-auto text-xs whitespace-pre-wrap">{message}</AlertDescription>
      <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng")} onClick={onClose}>
        <X />
      </Button>
    </Alert>,
    corner(),
  );
}
