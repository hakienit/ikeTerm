import type { ITheme } from "@xterm/xterm";

/** Palette of one theme. The names follow the design drafts in docs/ui-sandbox/2026-10-20-polish-drafts.html. */
type Palette = {
  /** App background, behind the panes. */
  bg: string;
  /** Sidebar, cards, popovers. */
  side: string;
  /** Terminal background. */
  panel: string;
  /** Selected and hovered rows, secondary buttons. */
  sel: string;
  /** Hairline borders, with alpha. */
  line: string;
  text: string;
  mut: string;
  /** Accent: primary button, focus ring, active pane. */
  acc: string;
  /** Text on the accent. */
  accfg: string;
  wait: string;
  busy: string;
  shell: string;
  err: string;
};

export type Theme = {
  id: string;
  name: string;
  tagline: string;
  dark: boolean;
  /** Corner radius in px for buttons, rows and panes. */
  radius: number;
  /** Replaces the UI font when set. */
  font?: string;
  /** Opacity of the app's backgrounds, 0.3 to 1. Below 1 the desktop shows through, blurred (macOS). */
  opacity?: number;
  /** A picture or a video behind the app (custom theme only), and how it fits the window. */
  image?: string;
  imageFit?: "cover" | "contain";
  palette: Palette;
  terminal: ITheme;
};

const darkAnsi = { black: "#3b3b48", white: "#d8d8e0", brightBlack: "#6b6b7a", brightWhite: "#ffffff" };
const lightAnsi = { black: "#2a2118", white: "#6e6354", brightBlack: "#6e6354", brightWhite: "#2a2118" };
const sliders = (dark: boolean) =>
  dark
    ? { scrollbarSliderBackground: "#ffffff1f", scrollbarSliderHoverBackground: "#ffffff3d", scrollbarSliderActiveBackground: "#ffffff52" }
    : { scrollbarSliderBackground: "#0000001f", scrollbarSliderHoverBackground: "#0000003d", scrollbarSliderActiveBackground: "#00000052" };

/** The standard 256-colour table, indices 16 to 255: the 6x6x6 cube, then the grey ramp. */
function ansi256(): string[] {
  const level = [0, 95, 135, 175, 215, 255];
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  const out: string[] = [];
  for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) out.push(`#${hex(level[r])}${hex(level[g])}${hex(level[b])}`);
  for (let i = 0; i < 24; i++) out.push(`#${hex(8 + 10 * i).repeat(3)}`);
  return out;
}

/** `a` mixed with `b` by `t` (0 is a, 1 is b), as #rrggbb. */
function mix(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return (
    "#" +
    [0, 1, 2]
      .map((i) =>
        Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/** Claude Code paints its prompt line with 256-colour 237. The theme sets that one entry: the panel nudged towards the accent. */
const PROMPT_BAND = 237;

/** `table` with the prompt band entry set from `p`. */
function promptBand(table: string[] | undefined, p: Palette): string[] {
  const out = [...(table ?? ansi256())];
  out[PROMPT_BAND - 16] = mix(p.panel, p.acc, 0.14);
  return out;
}

/** Terminal colors: text, cursor, selection and the six ANSI hues, taken from the palette. */
function term(p: Palette, o: { fg: string; red: string; green: string; yellow: string; blue: string; magenta: string; cyan: string; dark: boolean }): ITheme {
  const { fg, red, green, yellow, blue, magenta, cyan, dark } = o;
  const extendedAnsi = ansi256();
  extendedAnsi[PROMPT_BAND - 16] = mix(p.panel, p.acc, 0.14);
  return {
    extendedAnsi,
    background: p.panel,
    foreground: fg,
    cursor: p.acc,
    cursorAccent: p.panel,
    selectionBackground: `${p.acc}55`,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    brightRed: red,
    brightGreen: green,
    brightYellow: yellow,
    brightBlue: blue,
    brightMagenta: magenta,
    brightCyan: cyan,
    ...(dark ? darkAnsi : lightAnsi),
    ...sliders(dark),
  };
}

const indigo: Palette = {
  bg: "#0b0b10",
  side: "#0e0e14",
  panel: "#08080c",
  sel: "#1a1a24",
  line: "#ffffff14",
  text: "#ececf1",
  mut: "#9a9aa8",
  acc: "#7c7cf5",
  accfg: "#ffffff",
  wait: "#f5a524",
  busy: "#3ecf8e",
  shell: "#8b8bf7",
  err: "#f87171",
};
const amber: Palette = {
  bg: "#121212",
  side: "#161616",
  panel: "#0d0d0d",
  sel: "#1f1d18",
  line: "#ffffff1c",
  text: "#e8e6e1",
  mut: "#a09d96",
  acc: "#ffb000",
  accfg: "#000000",
  wait: "#ffb000",
  busy: "#7fd962",
  shell: "#6cb6ff",
  err: "#ff6b6b",
};
const frost: Palette = {
  bg: "#0a1215",
  side: "#0f1b20",
  panel: "#071014",
  sel: "#16282e",
  line: "#8fe3dc1f",
  text: "#e6f3f2",
  mut: "#8fb0b0",
  acc: "#4fd1c5",
  accfg: "#04201e",
  wait: "#ffbf5a",
  busy: "#5fe3a1",
  shell: "#79b8ff",
  err: "#ff8a8a",
};
const paper: Palette = {
  bg: "#f4efe6",
  side: "#ede7db",
  panel: "#fbf8f2",
  sel: "#e3dccd",
  line: "#2a201420",
  text: "#2a2118",
  mut: "#6e6354",
  acc: "#c2542d",
  accfg: "#ffffff",
  wait: "#b7791f",
  busy: "#2f855a",
  shell: "#3b6fb6",
  err: "#c53030",
};
const dusk: Palette = {
  bg: "#191724",
  side: "#1f1d2e",
  panel: "#16141f",
  sel: "#26233a",
  line: "#e0def41a",
  text: "#e0def4",
  mut: "#908caa",
  acc: "#ebbcba",
  accfg: "#191724",
  wait: "#f6c177",
  busy: "#9ccfd8",
  shell: "#c4a7e7",
  err: "#eb6f92",
};
const ink: Palette = {
  bg: "#000000",
  side: "#050505",
  panel: "#000000",
  sel: "#141414",
  line: "#ffffff1f",
  text: "#fafafa",
  mut: "#a1a1a1",
  acc: "#ffffff",
  accfg: "#000000",
  wait: "#f5a524",
  busy: "#3ecf8e",
  shell: "#52a8ff",
  err: "#ff5555",
};

export const THEMES: Theme[] = [
  {
    id: "midnight",
    name: "Midnight Indigo",
    tagline: "Nền gần đen, màu chàm. Bản mặc định.",
    dark: true,
    radius: 12,
    palette: indigo,
    terminal: term(indigo, {
      fg: "#cfcfd9",
      red: "#f87171",
      green: "#3ecf8e",
      yellow: "#f5a524",
      blue: "#8b8bf7",
      magenta: "#c084fc",
      cyan: "#5ad1e6",
      dark: true,
    }),
  },
  {
    id: "amber",
    name: "Graphite Amber",
    tagline: "Kiểu terminal: font mono, góc vuông, hổ phách.",
    dark: true,
    radius: 3,
    font: 'ui-monospace, "SF Mono", Menlo, monospace',
    palette: amber,
    terminal: term(amber, {
      fg: "#d8d5ce",
      red: "#ff6b6b",
      green: "#7fd962",
      yellow: "#ffb000",
      blue: "#6cb6ff",
      magenta: "#d19bff",
      cyan: "#66d9d0",
      dark: true,
    }),
  },
  {
    id: "frost",
    name: "Frost Glass",
    tagline: "Xanh ngọc lạnh, bo tròn lớn.",
    dark: true,
    radius: 18,
    palette: frost,
    terminal: term(frost, {
      fg: "#cfe6e4",
      red: "#ff8a8a",
      green: "#5fe3a1",
      yellow: "#ffbf5a",
      blue: "#79b8ff",
      magenta: "#c8a2ff",
      cyan: "#4fd1c5",
      dark: true,
    }),
  },
  {
    id: "paper",
    name: "Paper Light",
    tagline: "Chế độ sáng: giấy kem, mực nâu, đất nung.",
    dark: false,
    radius: 12,
    palette: paper,
    terminal: term(paper, {
      fg: "#2f2820",
      red: "#c53030",
      green: "#2f855a",
      yellow: "#b7791f",
      blue: "#3b6fb6",
      magenta: "#8e44ad",
      cyan: "#1a8a8a",
      dark: false,
    }),
  },
  {
    id: "dusk",
    name: "Dusk Rosé",
    tagline: "Tím hoàng hôn, hồng đào, màu pastel.",
    dark: true,
    radius: 14,
    palette: dusk,
    terminal: term(dusk, {
      fg: "#e0def4",
      red: "#eb6f92",
      green: "#9ccfd8",
      yellow: "#f6c177",
      blue: "#c4a7e7",
      magenta: "#ebbcba",
      cyan: "#9ccfd8",
      dark: true,
    }),
  },
  {
    id: "ink",
    name: "Ink Mono",
    tagline: "Đen trắng, màu chỉ dành cho trạng thái.",
    dark: true,
    radius: 8,
    palette: ink,
    terminal: term(ink, {
      fg: "#e5e5e5",
      red: "#ff5555",
      green: "#3ecf8e",
      yellow: "#f5a524",
      blue: "#52a8ff",
      magenta: "#c792ea",
      cyan: "#4dd0e1",
      dark: true,
    }),
  },
];

export const DEFAULT_THEME = "midnight";
const KEY = "iketerm.theme";

/** The theme with this id, or the default for an unknown or missing id. "custom" is the user's own theme. */
export function themeById(id: string | null | undefined): Theme {
  if (id === CUSTOM_THEME) return userTheme(customTheme());
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
}

/** CSS custom properties of a theme. They override the defaults in index.css. */
export function cssVars(t: Theme): Record<string, string> {
  const p = t.palette;
  // See-through: the surfaces get the opacity; popovers and dialogs stay solid so their text stays readable.
  const see = (c: string) => (seeThrough(t) ? alpha(c, t.opacity!) : c);
  return {
    "--background": see(p.bg),
    // The app shell lies under every surface; see-through, it paints nothing, so each surface's opacity counts once instead of stacking.
    "--shell": seeThrough(t) ? "transparent" : p.bg,
    "--foreground": p.text,
    "--card": see(p.side),
    "--card-foreground": p.text,
    "--popover": p.side,
    "--popover-foreground": p.text,
    "--primary": p.acc,
    "--primary-foreground": p.accfg,
    "--secondary": p.sel,
    "--secondary-foreground": p.text,
    "--muted": p.sel,
    "--muted-foreground": p.mut,
    "--accent": p.sel,
    "--accent-foreground": p.text,
    "--destructive": p.err,
    "--border": p.line,
    "--input": p.line,
    "--ring": p.acc,
    "--sidebar": see(p.side),
    "--sidebar-foreground": p.text,
    "--sidebar-primary": p.acc,
    "--sidebar-primary-foreground": p.accfg,
    "--sidebar-accent": p.sel,
    "--sidebar-accent-foreground": p.text,
    "--sidebar-border": p.line,
    "--sidebar-ring": p.acc,
    "--terminal": see(p.panel),
    "--state-waiting": p.wait,
    "--state-busy": p.busy,
    "--state-shell": p.shell,
    "--state-error": p.err,
    "--radius": `${t.radius / 16}rem`,
  };
}

export function currentThemeId(): string {
  return themeById(localStorage.getItem(KEY)).id;
}

/** The user's own theme: built on one of the themes, with its own accent, app font and radius. A field left out keeps the base's value. */
/** Palette colors the custom theme can set. Borders (with alpha) and text on the accent follow from the others. */
export const CUSTOM_COLORS = ["acc", "bg", "side", "panel", "sel", "text", "mut", "wait", "busy", "shell", "err"] as const;
export type CustomColor = (typeof CUSTOM_COLORS)[number];
/** The 16 ANSI colors of the terminal, in the order a terminal numbers them. */
export const ANSI_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;
export type AnsiColor = (typeof ANSI_COLORS)[number];
export type Custom = {
  base?: string;
  colors?: Partial<Record<CustomColor, string>>;
  ansi?: Partial<Record<AnsiColor, string>>;
  font?: string;
  radius?: number;
  opacity?: number;
  image?: string;
  imageFit?: "cover" | "contain";
};
export const CUSTOM_THEME = "custom";
const CUSTOM_KEY = "iketerm.themeCustom";

/** App fonts to pick from. Geist is bundled; the others ship with macOS and have every Vietnamese letter. */
export const APP_FONTS = [
  { id: "geist", label: "Geist", family: '"Geist Variable", sans-serif' },
  { id: "system", label: "SF Pro", family: "-apple-system, system-ui, sans-serif" },
  { id: "mono", label: "SF Mono", family: "ui-monospace, Menlo, monospace" },
  { id: "serif", label: "New York", family: "ui-serif, Georgia, serif" },
] as const;

export function customTheme(): Custom {
  try {
    const c = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "{}");
    return c && typeof c === "object" ? c : {};
  } catch {
    return {};
  }
}

/** Saves the user's theme, and shows it at once while it is the chosen theme. */
export function setCustomTheme(c: Custom, live: Iterable<{ options: { theme?: ITheme; allowTransparency?: boolean } }> = []) {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(c));
  if (currentThemeId() === CUSTOM_THEME) applyTheme(CUSTOM_THEME, live);
}

/** The user's theme as a Theme. */
export function userTheme(c: Custom): Theme {
  const base = THEMES.find((t) => t.id === c.base) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
  return { ...withCustom(base, c), id: CUSTOM_THEME, name: "Custom", tagline: "Theme của bạn, dựng trên {base}." };
}

/** Black or white, whichever reads better on `hex` (#rrggbb). */
export function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

/** `t` with the user's changes. */
export function withCustom(t: Theme, c: Custom): Theme {
  const hexes = <K extends string>(keys: readonly K[], from: Partial<Record<K, string>> | undefined) =>
    Object.fromEntries(
      keys.flatMap((k) => {
        const v = from?.[k];
        return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? [[k, v]] : [];
      }),
    ) as Partial<Record<K, string>>;
  const set: Partial<Palette> = hexes(CUSTOM_COLORS, c.colors);
  const ansi = hexes(ANSI_COLORS, c.ansi);
  const palette = { ...t.palette, ...set };
  if (set.acc) palette.accfg = textOn(set.acc);
  // A border drawn in the text color, faint, as the themes do.
  if (set.text) palette.line = set.text + (t.dark ? "1f" : "26");
  const font = APP_FONTS.find((f) => f.id === c.font)?.family;
  return {
    ...t,
    radius: typeof c.radius === "number" && c.radius >= 0 && c.radius <= 16 ? c.radius : t.radius,
    opacity: typeof c.opacity === "number" && c.opacity >= 0.3 && c.opacity < 1 ? c.opacity : t.opacity,
    image: typeof c.image === "string" && c.image ? c.image : t.image,
    imageFit: c.imageFit === "contain" ? "contain" : "cover",
    font: font ?? t.font,
    palette,
    terminal: {
      ...t.terminal,
      ...(set.acc && { cursor: set.acc, selectionBackground: `${set.acc}55` }),
      ...(set.panel && { background: set.panel, cursorAccent: set.panel }),
      ...(set.text && { foreground: set.text }),
      // Claude Code's prompt band follows the panel and the accent, as in the themes.
      ...((set.acc || set.panel) && { extendedAnsi: promptBand(t.terminal.extendedAnsi, palette) }),
      ...ansi,
    },
  };
}

/** Whether a theme lets the desktop show through. */
export const seeThrough = (t: Theme) => (t.opacity ?? 1) < 1;

/** `hex` (#rrggbb) at opacity `a`. */
function alpha(hex: string, a: number): string {
  return (
    hex +
    Math.round(a * 255)
      .toString(16)
      .padStart(2, "0")
  );
}

/** Sets a theme on the page and on every live terminal, and remembers it across restarts. `live` is the terminals map. */
export function applyTheme(id: string, live: Iterable<{ options: { theme?: ITheme; allowTransparency?: boolean } }> = []) {
  const t = themeById(id);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(cssVars(t))) root.style.setProperty(k, v);
  root.classList.toggle("dark", t.dark);
  // The app's root pane paints --background; the body painting it too would make a see-through window twice as solid.
  document.body.style.background = seeThrough(t) ? "transparent" : "";
  root.style.colorScheme = t.dark ? "dark" : "light";
  if (t.font) root.style.setProperty("font-family", t.font);
  else root.style.removeProperty("font-family");
  root.dataset.theme = t.id;
  localStorage.setItem(KEY, t.id);
  for (const term of live) {
    term.options.allowTransparency = seeThrough(t);
    term.options.theme = terminalColors(t);
  }
}

/** The terminal colors of the saved theme, for a terminal that is about to open. */
export function terminalTheme(): ITheme {
  return terminalColors(themeById(localStorage.getItem(KEY)));
}

/** Whether terminals about to open let the pane behind them show through. */
export function terminalSeeThrough(): boolean {
  return seeThrough(themeById(localStorage.getItem(KEY)));
}

/** A see-through terminal paints no background of its own: the pane's (--terminal) shows through it. */
function terminalColors(t: Theme): ITheme {
  return seeThrough(t) ? { ...t.terminal, background: "#00000000" } : t.terminal;
}
