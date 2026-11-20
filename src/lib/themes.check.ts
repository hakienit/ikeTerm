// Run: node --experimental-strip-types src/lib/themes.check.ts
import { THEMES, cssVars, DEFAULT_THEME, textOn, themeById, userTheme, withCustom } from "./themes.ts";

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

// Custom: a field left out keeps the theme's value; a bad value is ignored.
{
  const base = themeById(DEFAULT_THEME);
  if (withCustom(base, {}).palette.acc !== base.palette.acc) throw new Error("empty custom keeps the accent");
  const c = withCustom(base, { colors: { acc: "#ffcc00", panel: "#102030" }, radius: 0, font: "mono" });
  if (c.palette.acc !== "#ffcc00" || c.palette.accfg !== "#000000" || c.radius !== 0 || !c.font?.includes("ui-monospace")) throw new Error("custom applies");
  if (c.terminal.background !== "#102030" || cssVars(c)["--terminal"] !== "#102030") throw new Error("terminal color reaches the terminal");
  const a = withCustom(base, { ansi: { red: "#ff0000", brightBlue: "#0000ff", green: "nope" } });
  if (a.terminal.red !== "#ff0000" || a.terminal.brightBlue !== "#0000ff" || a.terminal.green !== base.terminal.green)
    throw new Error("ANSI colors apply, bad ones ignored");
  if (c.terminal.extendedAnsi === base.terminal.extendedAnsi) throw new Error("prompt band follows the panel");
  if (withCustom(base, { colors: { acc: "red" }, radius: 99 }).palette.acc !== base.palette.acc) throw new Error("bad accent ignored");
  if (withCustom(base, { radius: 99 }).radius !== base.radius) throw new Error("bad radius ignored");
  const u = userTheme({ base: "paper", colors: { acc: "#ffcc00" } });
  if (u.id !== "custom" || u.dark !== themeById("paper").dark || u.palette.bg !== themeById("paper").palette.bg || u.palette.acc !== "#ffcc00")
    throw new Error("custom theme is built on its base");
  if (userTheme({ base: "nope" }).palette.bg !== base.palette.bg) throw new Error("unknown base falls back");
  const glass = userTheme({ opacity: 0.5 });
  if (cssVars(glass)["--background"] !== base.palette.bg + "80" || cssVars(glass)["--popover"] !== base.palette.side)
    throw new Error("see-through backgrounds, solid popovers");
  if (cssVars(userTheme({ opacity: 1 }))["--background"] !== base.palette.bg) throw new Error("opacity 1 stays solid");
  if (userTheme({ opacity: 0.1 }).opacity !== undefined) throw new Error("opacity below 0.3 ignored");
  if (textOn("#1e3a8a") !== "#ffffff" || textOn("#fde047") !== "#000000") throw new Error("text on accent");
}
