/** Quotes a dropped path so it stays one word in the shell. Windows paths cannot hold `"`, so double quotes are safe there. */
export function shellQuote(path: string, windows: boolean): string {
  return windows ? `"${path}"` : `'${path.replaceAll("'", `'\\''`)}'`;
}
