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

/** The theme with this id, or the default for an unknown or missing id. */
export function themeById(id: string | null | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
}

/** CSS custom properties of a theme. They override the defaults in index.css. */
export function cssVars(t: Theme): Record<string, string> {
  const p = t.palette;
  return {
    "--background": p.bg,
    "--foreground": p.text,
    "--card": p.side,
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
    "--sidebar": p.side,
    "--sidebar-foreground": p.text,
    "--sidebar-primary": p.acc,
    "--sidebar-primary-foreground": p.accfg,
    "--sidebar-accent": p.sel,
    "--sidebar-accent-foreground": p.text,
    "--sidebar-border": p.line,
    "--sidebar-ring": p.acc,
    "--terminal": p.panel,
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

/** Sets a theme on the page and on every live terminal, and remembers it across restarts. `live` is the terminals map. */
export function applyTheme(id: string, live: Iterable<{ options: { theme?: ITheme } }> = []) {
  const t = themeById(id);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(cssVars(t))) root.style.setProperty(k, v);
  root.classList.toggle("dark", t.dark);
  root.style.colorScheme = t.dark ? "dark" : "light";
  if (t.font) root.style.setProperty("font-family", t.font);
  else root.style.removeProperty("font-family");
  root.dataset.theme = t.id;
  localStorage.setItem(KEY, t.id);
  for (const term of live) term.options.theme = t.terminal;
}

/** The terminal colors of the saved theme, for a terminal that is about to open. */
export function terminalTheme(): ITheme {
  return themeById(localStorage.getItem(KEY)).terminal;
}
