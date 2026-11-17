// Run: node --experimental-strip-types src/lib/sources.check.ts
import { parseDiff } from "./review.ts";
import { changeMarks, fileType, tokenize, treeRows } from "./sources.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const paths = ["b.txt", "src/z.ts", "src/lib/a.ts", "a.txt", "docs/x.md", "a.txt"];
const show = (open: string[]) => treeRows(paths, new Set(open)).map((r) => `${"  ".repeat(r.depth)}${r.name}${r.kind === "dir" ? "/" : ""}`);
eq(show([]), ["docs/", "src/", "a.txt", "b.txt"], "folders first, closed, no duplicate");
eq(show(["src"]), ["docs/", "src/", "  lib/", "  z.ts", "a.txt", "b.txt"], "one folder open");
eq(treeRows(paths, new Set(["src", "src/lib"])).find((r) => r.name === "a.ts")?.path, "src/lib/a.ts", "nested path");

// Line 2 replaces a removed line, line 3 is new, and line 5 follows a removal.
const marks = changeMarks(parseDiff("@@ -1,5 +1,5 @@\n keep\n-old\n+new\n+extra\n same\n-gone\n tail"));
eq(
  [...marks],
  [
    [2, "mod"],
    [3, "add"],
    [5, "del"],
  ],
  "change marks",
);

const kinds = (text: string, ext: string) => tokenize(text, ext).map((line) => line.map((t) => `${t.kind ?? "-"}:${t.text}`));
eq(kinds('const a = "x//y"; // why', "ts"), [["kw:const", "-: a = ", 'str:"x//y"', "-:; ", "com:// why"]], "a // inside a string is not a comment");
eq(kinds("/* a\nb */ let n = 12", "ts"), [["com:/* a"], ["com:b */", "-: ", "kw:let", "-: n = ", "num:12"]], "a block comment spans lines");
eq(kinds("fn f<'a>(x: &'a str)", "rs"), [["kw:fn", "-: f<'a>(x: &'a str)"]], "a Rust lifetime is not a string");
eq(kinds("it's plain", "txt"), [["-:it's plain"]], "an unknown type stays plain");
eq(kinds("foo(Bar)", "ts"), [["fn:foo", "-:(", "type:Bar", "-:)"]], "a call and a type name");
eq(
  kinds("# Title\n1. **Start:** run `git fetch`, see [roles](a.md)", "md"),
  [["head:# Title"], ["num:1.", "-: ", "kw:**Start:**", "-: run ", "str:`git fetch`", "-:, see ", "fn:[roles](a.md)"]],
  "markdown heading, list, bold, code and link",
);
eq(
  [fileType("App.tsx").name, fileType("git.rs").name, fileType("README.md").name, fileType(".gitignore").name],
  ["TypeScript JSX", "Rust", "Markdown", "Git"],
  "file types",
);
eq(fileType("Dockerfile").name, "Docker", "a type by file name");
eq(fileType("noext").name, "Text", "unknown is plain text");
eq(kinds("x = 1 # note", "py"), [["-:x = ", "num:1", "-: ", "com:# note"]], "hash comments");
eq(tokenize("a\n\nb", "ts").length, 3, "empty lines are kept");
console.log("sources ok");
