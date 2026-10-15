// Run: node --experimental-strip-types src/lib/shellQuote.check.ts
import { shellQuote } from "./shellQuote.ts";

const cases: [string, boolean, string][] = [
  ["/a b/c.txt", false, "'/a b/c.txt'"],
  ["/it's", false, `'/it'\\''s'`],
  ["C:\\My Files\\a.txt", true, '"C:\\My Files\\a.txt"'],
];
for (const [path, windows, want] of cases) {
  const got = shellQuote(path, windows);
  if (got !== want) throw new Error(`shellQuote(${path}) = ${got}, want ${want}`);
}
console.log("shellQuote ok");
