import { LOGO_GLYPH } from "@/lib/logo";

/** The ikeTerm mark on a rounded square. It takes the theme's accent color, so it changes with the theme. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg role="img" aria-label="ikeTerm" viewBox="0 0 64 64" className={className}>
      <rect width="64" height="64" rx="16" fill="var(--primary)" />
      <g style={{ color: "var(--primary-foreground)" }} transform="translate(8 8) scale(.75)" dangerouslySetInnerHTML={{ __html: LOGO_GLYPH }} />
    </svg>
  );
}
