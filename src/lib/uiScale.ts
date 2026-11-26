/**
 * The app's own size: a scale for the whole interface (letters, padding, heights, corners all follow the root font size) and a
 * density that stretches or tightens spacing only. The terminal keeps its own font size. Both are kept per machine.
 */
export const SCALES = [85, 90, 100, 110, 125] as const;
export const DENSITIES = ["compact", "normal", "spacious"] as const;
export type Scale = (typeof SCALES)[number];
export type Density = (typeof DENSITIES)[number];
const SCALE_KEY = "iketerm.uiScale";
const DENSITY_KEY = "iketerm.uiDensity";
/** What one spacing step (Tailwind's 1 = 0.25rem) is multiplied by. */
const SPACING: Record<Density, number> = { compact: 0.85, normal: 1, spacious: 1.15 };

export function currentScale(): Scale {
  try {
    const n = Number(localStorage.getItem(SCALE_KEY));
    return (SCALES as readonly number[]).includes(n) ? (n as Scale) : 100;
  } catch {
    return 100;
  }
}
export function currentDensity(): Density {
  try {
    const d = localStorage.getItem(DENSITY_KEY);
    return (DENSITIES as readonly string[]).includes(d ?? "") ? (d as Density) : "normal";
  } catch {
    return "normal";
  }
}

/** Puts the saved scale and density on the page; `next` changes and saves one or both first. */
export function applyUi(next: { scale?: Scale; density?: Density } = {}) {
  try {
    if (next.scale) localStorage.setItem(SCALE_KEY, String(next.scale));
    if (next.density) localStorage.setItem(DENSITY_KEY, next.density);
  } catch {
    // storage blocked: the choice still applies until the page reloads
  }
  const root = document.documentElement;
  root.style.fontSize = `${(16 * (next.scale ?? currentScale())) / 100}px`;
  root.style.setProperty("--spacing", `${0.25 * SPACING[next.density ?? currentDensity()]}rem`);
  window.dispatchEvent(new Event("iketerm-ui"));
}
