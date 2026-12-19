import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { PASTE_TEXT, pasteFileOk } from "./termImages";

/**
 * Saves a clipboard or attached image in the paste folder. Over PASTE_FILE_MAX it is refused before it is read: the
 * rejection is a string, the same shape as an `invoke` rejection, so a caller's `String(err)` shows it as is.
 */
export async function saveClipboardImage(file: File): Promise<{ path: string; bytes: Uint8Array }> {
  if (!pasteFileOk(file.size)) return Promise.reject(tr(PASTE_TEXT.file));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const path = await invoke<string>("save_clipboard_image", bytes, { headers: { type: file.type } });
  return { path, bytes };
}

/** Wraps text in a bracketed paste, so newlines in it are not run as Enter. ESC is stripped, so the text cannot close the paste early. */
export function bracketedPaste(text: string): string {
  return "\x1b[200~" + text.replaceAll("\x1b", "") + "\x1b[201~";
}

/** Pastes the prompt, then Enter in its own write, so Claude Code takes the paste as one block and then submits it. */
export async function submitPrompt(id: string, prompt: string) {
  await invoke("pty_write", { id, data: bracketedPaste(prompt) });
  await new Promise((r) => setTimeout(r, 200));
  await invoke("pty_write", { id, data: "\r" });
}
