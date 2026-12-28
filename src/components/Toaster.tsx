import { useSyncExternalStore, type ReactNode } from "react";
import { Floating } from "@/components/ui/floating";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UpdateCard } from "@/components/UpdateCard";
import { tr } from "@/lib/i18n";
import { toast, toasts, type ToastKind } from "@/lib/toast";
import { cn } from "@/lib/utils";

const LOOK: Record<ToastKind, { icon: typeof Info; className: string }> = {
  success: { icon: CircleCheck, className: "text-state-busy" },
  info: { icon: Info, className: "text-primary" },
  warning: { icon: TriangleAlert, className: "text-state-waiting" },
  error: { icon: CircleAlert, className: "text-destructive" },
};

/** Toasts in the bottom-right corner, newest at the bottom. Mounted once at the root of the app; raise one with `toast.*`. */
export function Toaster({ children }: { children?: ReactNode }) {
  const list = useSyncExternalStore(toasts.subscribe, toasts.get);
  return (
    <div
      id="toasts"
      className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(420px,calc(100vw-32px))] flex-col items-stretch gap-2"
      // A press here is not a press "outside": whatever closes on one of those (a dialog with what is typed in it, a menu, a drawer) listens on the
      // document, and this keeps the press from reaching it. Not by asking the dialog who was pressed: it asks after the click, and the button is gone.
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.stopPropagation();
        // nor does a press on a button here move the focus: the caret stays in the field being typed in
        if ((e.target as Element).closest("button")) e.preventDefault();
      }}
    >
      <UpdateCard />
      {children}
      {list.map((t) => {
        const { icon: Icon, className } = LOOK[t.kind];
        return (
          <Floating
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            data-kind={t.kind}
            data-toast={t.id}
            className="pointer-events-auto flex animate-in items-start gap-2 py-2 pr-1.5 pl-3 text-sm fade-in slide-in-from-bottom-2"
          >
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", className)} />
            <p className={cn("max-h-48 min-w-0 flex-1 overflow-auto text-xs leading-5 whitespace-pre-wrap", t.kind === "error" && "text-destructive")}>
              {t.message}
            </p>
            {t.action && (
              <Button variant="outline" size="xs" onClick={() => toast.act(t.id)}>
                {t.action.label}
              </Button>
            )}
            <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng")} onClick={() => toast.dismiss(t.id)}>
              <X />
            </Button>
          </Floating>
        );
      })}
    </div>
  );
}
