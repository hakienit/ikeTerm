/** Wraps text in a bracketed paste, so newlines in it are not run as Enter. ESC is stripped, so the text cannot close the paste early. */
export function bracketedPaste(text: string): string {
  return "\x1b[200~" + text.replaceAll("\x1b", "") + "\x1b[201~";
}
