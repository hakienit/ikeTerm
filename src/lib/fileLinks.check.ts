// Run: node --experimental-strip-types src/lib/fileLinks.check.ts
import { pathCandidates, textAt } from "./fileLinks.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
};
const texts = (line: string) => pathCandidates(line).map((c) => c.text);

eq(texts("error in src/app/main.ts:12:5 here"), ["src/app/main.ts:12:5"], "relative path with line and column");
eq(texts("  at ./lib/a.js:3"), ["./lib/a.js:3"], "dot path with line");
eq(texts("wrote /tmp/out.log and ~/notes.md"), ["/tmp/out.log", "~/notes.md"], "absolute and home paths");
eq(texts("modified:   README.md"), ["README.md"], "a bare name with an extension");
eq(texts("see https://example.com/a/b.html now"), [], "a URL is the web-links addon's");
eq(texts("version 1.5 and hello world"), [], "numbers and words are not paths");
eq(pathCandidates("x src/a.ts")[0].at, 2, "where it starts");
eq(textAt("⏺ Read(src/a.ts) x", 9), { text: "src/a.ts", url: false }, "the path under a column");
eq(textAt("see https://a.com/x. ok", 10), { text: "https://a.com/x", url: true }, "a URL without its full stop");
eq(textAt("see src/a.ts", 1), null, "no link under the column");
console.log("fileLinks: ok");
