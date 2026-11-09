/** `claude --model "a b"` into `["claude", "--model", "a b"]`. Double or single quotes keep spaces; there are no escapes. */
export function splitArgs(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** The reverse of `splitArgs`: a word with a space or a quote is wrapped in the other kind of quote. */
export function joinArgs(argv: string[]): string {
  return argv.map((a) => (a === "" || /[\s"']/.test(a) ? (a.includes('"') ? `'${a}'` : `"${a}"`) : a)).join(" ");
}
