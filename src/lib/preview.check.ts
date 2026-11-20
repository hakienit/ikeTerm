// Run: node --experimental-strip-types src/lib/preview.check.ts
import { diffKind, extOf, kindOf, logLevel, parseCsv, sideBySide, splitLine } from "./preview.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
};

eq(
  ["a/README.md", "x.PNG", "y.tsx", "Makefile", ".env", "a.tar.gz", "SOW.pdf", "fix.patch", "dev.log"].map(kindOf),
  ["md", "img", "code", "code", "code", "code", "pdf", "diff", "log"],
  "kinds",
);
eq(extOf("/x/.env"), "", "a dotfile has no extension");
eq(extOf("dir.v2/file"), "", "a dot in a folder is not an extension");
eq(splitLine("src/a.ts:12:5"), ["src/a.ts", 12, 5], "line and column");
eq(splitLine("src/a.ts:12"), ["src/a.ts", 12, null], "line");
eq(splitLine("src/a.ts"), ["src/a.ts", null, null], "none");
eq(
  parseCsv('a,b\n1,"x, ""y"""\r\n2,"two\nlines"'),
  [
    ["a", "b"],
    ["1", 'x, "y"'],
    ["2", "two\nlines"],
  ],
  "quotes, commas, CRLF, new lines",
);
eq(
  parseCsv("a\tb\n1\t2\n", "\t"),
  [
    ["a", "b"],
    ["1", "2"],
  ],
  "tsv, trailing new line",
);
eq(["ERROR boom", "    at f (a.js:1)", "WARN x", "INFO up", "plain"].map(logLevel), ["e", "e", "w", "i", ""], "log levels");
eq(["diff --git a/x b/x", "@@ -1 +1 @@", "+a", "-b", " c"].map(diffKind), ["file", "hunk", "add", "del", ""], "diff lines");
const two = sideBySide("--- a/x\n+++ b/x\n@@ -10,3 +10,4 @@\n keep\n-old\n+new\n+more\n end\n");
eq(
  two.map((r) => ("head" in r ? r.kind : `${r.left ? r.left.n + r.left.kind : "-"}|${r.right ? r.right.n + r.right.kind : "-"}`)),
  ["file", "file", "hunk", "10|10", "11del|11add", "-|12add", "12|13"],
  "two columns: numbers from the hunk, a change side by side, an extra line alone",
);
console.log("preview: ok");
