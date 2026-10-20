import { invoke } from "@tauri-apps/api/core";
import { themeById } from "./themes";

/**
 * The ikeTerm mark in a 64 x 64 box: `i` (its dot is a block cursor) and `k` (its arms are two branches that end in
 * status dots), standing on a stack of layers (one layer per worktree). It paints with `currentColor`.
 */
export const LOGO_GLYPH =
  '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M14.5 24v11" stroke-width="5.5"/>' +
  '<path d="M31 8v27M31 23l13-11M31 23l13 11" stroke-width="5"/>' +
  '<path d="M10 44l22 8 22-8" stroke-width="4" opacity=".6"/>' +
  '<path d="M10 53l22 8 22-8" stroke-width="4" opacity=".3"/></g>' +
  '<g fill="currentColor"><rect x="9" y="8" width="11" height="9" rx="2"/><circle cx="48" cy="9" r="4.5"/><circle cx="48" cy="37" r="4.5" opacity=".5"/></g>';

/** The Dock icon as a 512px PNG: a rounded square in the theme's accent color with the mark on it, padded like other macOS icons. */
async function dockPng(themeId: string): Promise<Uint8Array> {
  const { acc, accfg } = themeById(themeId).palette;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="320" height="320" color="${accfg}">${LOGO_GLYPH}</svg>`;
  const mark = new Image();
  mark.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await mark.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const g = canvas.getContext("2d")!;
  g.fillStyle = acc;
  g.beginPath();
  g.roundRect(41, 41, 430, 430, 96);
  g.fill();
  g.drawImage(mark, 96, 96);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  return new Uint8Array(await blob!.arrayBuffer());
}

/** Sets the Dock icon to the theme's. The icon file in the app bundle is one fixed color, so this repaints it while the app runs. */
export async function applyDockIcon(themeId: string): Promise<void> {
  try {
    await invoke("set_dock_icon", await dockPng(themeId));
  } catch (e) {
    console.warn("dock icon not set:", e);
  }
}
