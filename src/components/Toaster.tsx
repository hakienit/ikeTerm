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
    <div id="toasts" className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(420px,calc(100vw-32px))] flex-col items-stretch gap-2">
      <UpdateCard />
      {children}
      {list.map((t) => {
        const { icon: Icon, className } = LOOK[t.kind];
        return (
          <Floating
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            data-kind={t.kind}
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
