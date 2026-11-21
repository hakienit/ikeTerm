import * as THREE from "three";

/**
 * Themes: the palettes that follow ikeTerm's own themes.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupThemes(o) {
  Object.defineProperties(o, {
    APP: { get: () => APP, configurable: true },
    appTheme: { get: () => appTheme, configurable: true },
  });
  // The world follows ikeTerm's own theme (src/lib/themes.ts palettes), in a plain modern studio; ambience sets the mood.
  const APP = {
    midnight: [
      "Midnight Indigo",
      {
        bg: "#0b0b10",
        side: "#0e0e14",
        sel: "#1a1a24",
        text: "#ececf1",
        mut: "#9a9aa8",
        acc: "#7c7cf5",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#8b8bf7",
        err: "#f87171",
      },
      true,
    ],
    amber: [
      "Graphite Amber",
      {
        bg: "#121212",
        side: "#161616",
        sel: "#1f1d18",
        text: "#e8e6e1",
        mut: "#a09d96",
        acc: "#ffb000",
        wait: "#ffb000",
        busy: "#7fd962",
        shell: "#6cb6ff",
        err: "#ff6b6b",
      },
      true,
    ],
    frost: [
      "Frost Glass",
      {
        bg: "#0a1215",
        side: "#0f1b20",
        sel: "#16282e",
        text: "#e6f3f2",
        mut: "#8fb0b0",
        acc: "#4fd1c5",
        wait: "#ffbf5a",
        busy: "#5fe3a1",
        shell: "#79b8ff",
        err: "#ff8a8a",
      },
      true,
    ],
    paper: [
      "Paper Light",
      {
        bg: "#f4efe6",
        side: "#ede7db",
        sel: "#e3dccd",
        text: "#2a2118",
        mut: "#6e6354",
        acc: "#c2542d",
        wait: "#b7791f",
        busy: "#2f855a",
        shell: "#3b6fb6",
        err: "#c53030",
      },
      false,
    ],
    dusk: [
      "Dusk Rosé",
      {
        bg: "#191724",
        side: "#1f1d2e",
        sel: "#26233a",
        text: "#e0def4",
        mut: "#908caa",
        acc: "#ebbcba",
        wait: "#f6c177",
        busy: "#9ccfd8",
        shell: "#c4a7e7",
        err: "#eb6f92",
      },
      true,
    ],
    ink: [
      "Ink Mono",
      {
        bg: "#000000",
        side: "#050505",
        sel: "#141414",
        text: "#fafafa",
        mut: "#a1a1a1",
        acc: "#ffffff",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#52a8ff",
        err: "#ff5555",
      },
      true,
    ],
  };
  const hexN = (h) => new THREE.Color(h).getHex();
  const mix = (a, b, k) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();
  function appTheme(id) {
    const [name, p, dark] = APP[id];
    return {
      name,
      font: "Nunito",
      exposure: dark ? 0.95 : 0.9,
      ui: {
        "--bg": p.bg,
        "--side": p.side,
        "--card": p.sel,
        "--line": mix(p.sel, p.mut, 0.35),
        "--text": p.text,
        "--mut": p.mut,
        "--acc": p.acc,
        "--gold": p.acc,
      },
      status: { busy: hexN(p.busy), waiting: hexN(p.wait), shell: hexN(p.shell), stuck: hexN(p.err), idle: hexN(p.mut) },
      sky: hexN(p.bg),
      hemi: [0xfff4e6, hexN(mix(p.bg, "#3a3428", 0.5))],
      light: 0xffe2b0,
      floor: dark ? [mix(p.sel, "#6a4a32", 0.45), mix(p.sel, "#5a3e2a", 0.45), "planks"] : [mix("#c9a27a", p.bg, 0.3), mix("#b8916a", p.bg, 0.3), "planks"],
      wall: [hexN(dark ? mix(p.side, p.text, 0.22) : mix("#fbf8f2", p.acc, 0.06)), "plaster"],
      trim: hexN(mix(p.acc, dark ? p.side : "#ffffff", 0.45)),
      rug: [mix(p.acc, dark ? p.side : "#ffffff", 0.45), mix(p.text, p.acc, 0.3)],
      plant: hexN(mix("#4caf50", p.side, 0.25)),
      glass: [p.acc],
      ground: dark ? [mix("#3f6a3a", p.bg, 0.35), mix("#4a7a44", p.bg, 0.35)] : ["#7fa86a", "#8ab474"],
      wood: [hexN(mix("#8a5e3c", p.side, 0.25)), hexN(mix("#6a4630", p.side, 0.25))],
      skin: 0xffe3d3,
      iris: hexN(mix(p.acc, "#203040", 0.3)),
      looks: [
        { hair: 0x3a2a20, outfit: hexN(p.acc), accent: 0xffffff, hat: "none", style: "hoodie" },
        { hair: 0xe8b26a, outfit: 0xff8a65, accent: 0x2b2b2b, hat: "cap", style: "hoodie" },
        { hair: 0x1a1a1a, outfit: 0x66bb6a, accent: 0xfff3c4, hat: "beanie", style: "hoodie" },
        { hair: 0xc06040, outfit: 0x9575cd, accent: 0xffffff, hat: "headset", style: "hoodie", tails: true },
        { hair: 0x7a4a2a, outfit: 0xffd54f, accent: hexN(p.acc), hat: "bow", style: "hoodie", tails: true },
        { hair: 0xdddddd, outfit: 0x455a64, accent: 0xff7043, hat: "none", style: "hoodie" },
      ],
    };
  }
}
