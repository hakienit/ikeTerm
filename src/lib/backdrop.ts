import { invoke } from "@tauri-apps/api/core";
import { currentThemeId, themeById } from "./themes";

/** Files a background can be. Animated GIF, WebP and APNG play as images; the video kinds loop, muted. */
export const BACKDROP_IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "apng", "avif"];
export const BACKDROP_VIDEOS = ["mp4", "webm", "mov", "m4v"];

let shown: { path: string; url: string } | null = null;

/**
 * Puts the current theme's background picture behind the app, or takes it away. The picture keeps its aspect ratio:
 * "cover" fills the window and crops the overflow, "contain" shows all of it. The app's see-through backgrounds lie over it.
 */
export async function applyBackdrop() {
  const t = themeById(currentThemeId());
  let el = document.getElementById("app-backdrop");
  if (!t.image) {
    el?.remove();
    if (shown) URL.revokeObjectURL(shown.url);
    shown = null;
    return;
  }
  const video = BACKDROP_VIDEOS.includes(t.image.split(".").pop()!.toLowerCase());
  if (shown?.path !== t.image) {
    const bytes = await invoke<ArrayBuffer>("preview_bytes", { path: t.image }).catch(() => null);
    if (!bytes) return;
    if (shown) URL.revokeObjectURL(shown.url);
    shown = { path: t.image, url: URL.createObjectURL(new Blob([bytes])) };
    el?.remove();
    el = null;
  }
  if (!el) {
    el = document.createElement("div");
    el.id = "app-backdrop";
    el.setAttribute("aria-hidden", "true");
    // Behind every pane, never in the way of a click.
    el.style.cssText = "position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden";
    const media = video ? document.createElement("video") : document.createElement("img");
    if (media instanceof HTMLVideoElement) Object.assign(media, { autoplay: true, loop: true, muted: true, playsInline: true });
    media.src = shown.url;
    media.style.cssText = "width:100%;height:100%;display:block";
    el.append(media);
    document.body.prepend(el);
  }
  (el.firstElementChild as HTMLElement).style.objectFit = t.imageFit ?? "cover";
}
