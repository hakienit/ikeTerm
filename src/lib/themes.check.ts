// Run: node --experimental-strip-types src/lib/themes.check.ts
import { THEMES, cssVars, DEFAULT_THEME, themeById } from "./themes.ts";

const must = [
  "--background",
  "--foreground",
  "--card",
  "--popover",
  "--primary",
  "--primary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--border",
  "--input",
  "--ring",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-accent",
  "--sidebar-border",
  "--sidebar-primary",
  "--terminal",
  "--state-waiting",
  "--state-busy",
  "--state-shell",
  "--state-error",
  "--destructive",
];
if (THEMES.length !== 6) throw new Error("six themes");
if (new Set(THEMES.map((t) => t.id)).size !== 6) throw new Error("ids are unique");
for (const t of THEMES) {
  const v = cssVars(t);
  for (const k of must) if (!v[k]) throw new Error(`${t.id} lacks ${k}`);
  for (const k of ["background", "foreground", "cursor", "selectionBackground", "red", "green", "yellow", "blue", "magenta", "cyan", "black", "white"]) {
    if (!(t.terminal as Record<string, string>)[k]) throw new Error(`${t.id} terminal lacks ${k}`);
  }
}
if (themeById("nope").id !== DEFAULT_THEME) throw new Error("unknown id falls back");
if (themeById(null).id !== DEFAULT_THEME) throw new Error("null falls back");
if (
  THEMES.filter((t) => !t.dark)
    .map((t) => t.id)
    .join() !== "paper"
)
  throw new Error("only paper is light");
console.log("themes ok");
