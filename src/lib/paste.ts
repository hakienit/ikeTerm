import { invoke } from "@tauri-apps/api/core";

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
