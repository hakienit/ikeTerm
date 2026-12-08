import { tr } from "@/lib/i18n";

/**
 * Settings › Screens (IKE-238), only while the app runs from the dev server: a read-only canvas of the app's screens, one frame per
 * state, with node ids to copy. The canvas is docs/design/index.html, which the dev server serves; no build has it.
 */
export function ScreensPage() {
  return (
    <section aria-label={tr("Screens page")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <iframe title={tr("Screens")} src="/docs/design/index.html" className="min-h-0 w-full flex-1 border-0" />
    </section>
  );
}
