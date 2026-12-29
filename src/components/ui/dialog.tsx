import * as React from "react";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";

import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";
import { tr } from "@/lib/i18n";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-(--duration-base) ease-(--ease-out) supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

/** Whether the header draws the close button: a sticky header keeps it in view while the body scrolls. */
const CloseInHeader = React.createContext(false);

function CloseButton() {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" asChild>
      <Button variant="ghost" className="absolute top-3 right-3 z-20" size="icon-sm">
        <XIcon />
        <span className="sr-only">{tr("Đóng")}</span>
      </Button>
    </DialogPrimitive.Close>
  );
}

/** Puts the element's height on the dialog as `name`, so its scrollbar can stop short of the sticky header and footer. */
function useHeightVar(name: string) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    const box = el?.closest<HTMLElement>("[data-slot=dialog-content]");
    if (!el || !box) return;
    const ro = new ResizeObserver(() => box.style.setProperty(name, `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      box.style.removeProperty(name);
    };
  }, [name]);
  return ref;
}

function DialogContent({
  className,
  overlayClassName,
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  /** Replaces the backdrop's colour for one dialog (a picture view wants it darker). */
  overlayClassName?: string;
}) {
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      {/* Centred by top and translate, not by both edges with `height: fit-content`:
          WebKitGTK stretched such a box to its max height (IKE-471). */}
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed inset-x-0 top-1/2 z-50 mx-auto -translate-y-1/2 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] overflow-y-auto grid-cols-[minmax(0,1fr)] gap-5 rounded-xl bg-popover p-6 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-(--duration-base) ease-(--ease-out) outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        {...props}
        onOpenAutoFocus={(e) => {
          onOpenAutoFocus?.(e);
          if (e.defaultPrevented) return;
          // The close button comes first in the header, so Radix would focus it. A dialog with a field wants the keyboard there.
          const field =
            e.currentTarget instanceof HTMLElement
              ? e.currentTarget.querySelector<HTMLElement>("input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled)")
              : null;
          if (field) {
            e.preventDefault();
            field.focus();
          }
        }}
      >
        <CloseInHeader.Provider value={showCloseButton}>{children}</CloseInHeader.Provider>
        {/* Hidden by index.css when a header holds its own copy, which stays in view while the body scrolls. */}
        {showCloseButton && <CloseButton />}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  const ref = useHeightVar("--dialog-head");
  // Once the body scrolls under the header, the header casts a shadow so the two stay apart.
  React.useEffect(() => {
    const box = ref.current?.closest<HTMLElement>("[data-slot=dialog-content]");
    if (!box) return;
    const mark = () => box.toggleAttribute("data-scrolled", box.scrollTop > 0);
    mark();
    box.addEventListener("scroll", mark, { passive: true });
    return () => box.removeEventListener("scroll", mark);
  }, [ref]);
  return (
    <div
      ref={ref}
      data-slot="dialog-header"
      className={cn(
        "sticky -top-6 z-10 -mx-6 -mt-6 -mb-4 flex flex-col gap-2.5 rounded-t-xl border-b border-transparent bg-popover px-6 pt-6 pb-4 transition-shadow in-data-scrolled:border-border in-data-scrolled:shadow-md",
        className,
      )}
      {...props}
    >
      {children}
      {React.useContext(CloseInHeader) && <CloseButton />}
    </div>
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  const ref = useHeightVar("--dialog-foot");
  return (
    <div
      ref={ref}
      data-slot="dialog-footer"
      className={cn(
        // Wraps: a row of long labels (English is longer than Vietnamese here) would run out of the dialog's left edge, where it is cut.
        "sticky -bottom-6 z-10 -mx-6 -mb-6 flex flex-col-reverse gap-3 rounded-b-xl border-t bg-popover px-6 py-3.5 sm:flex-row sm:flex-wrap sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{tr("Đóng")}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn("font-heading text-base leading-none font-medium", className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground", className)}
      {...props}
    />
  );
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger };
