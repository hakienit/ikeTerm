// Run: node --experimental-strip-types src/lib/sources.check.ts
import { parseDiff } from "./review.ts";
import { changeMarks, fileType, folderStyle, refusals, tokenize, treeRows } from "./sources.ts";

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
// every file is a page with a short label (or a glyph) in its language colour
const badge = (n: string) => [fileType(n).label, fileType(n).glyph ?? null];
eq(
  ["App.tsx", "main.rs", "data.json", "README.md", "style.css", "run.sh", "x.py", "noext"].map((n) => fileType(n).label),
  ["TSX", "RS", "{}", "MD", "CSS", "SH", "PY", "TXT"],
  "labels by extension",
);
eq(badge("logo.png"), ["", "image"], "an image draws a picture, no label");
eq(badge(".env.local"), ["", "key"], "an env file warns with a key: it may hold secrets");
eq(badge("package-lock.json"), ["", "lock"], "a lockfile is a lock, before its .json");
eq(badge("Cargo.lock"), ["", "lock"], "any .lock is a lock");
eq(badge(".gitignore"), ["", "git"], "git files");
eq(
  ["package.json", "Cargo.toml", "Dockerfile", "tsconfig.json", "vite.config.ts", "LICENSE", "README.md"].map((n) => fileType(n).name),
  ["npm", "Cargo", "Docker", "TS config", "Vite config", "License", "Markdown"],
  "well-known files by name",
);
eq(fileType("Vite.Config.MTS").name, "Vite config", "names match in any case and any script extension");
eq(
  [folderStyle("src").dim, folderStyle("node_modules").dim, folderStyle("target").dim, folderStyle(".git").dim],
  [false, true, true, true],
  "build and vendor folders are dimmed",
);
eq(folderStyle("src").color !== folderStyle("docs").color, true, "special folders take their own colour");
eq(kinds("x = 1 # note", "py"), [["-:x = ", "num:1", "-: ", "com:# note"]], "hash comments");
eq(tokenize("a\n\nb", "ts").length, 3, "empty lines are kept");

// What the source view says above a file git would not read.
const NO = "a file that goes through a filter of git";
eq(refusals(NO, NO, "M"), [NO], "marks and blame refused in the same words: once");
eq(refusals(null, NO, undefined), [NO], "the blame of a file with no change");
eq(refusals("one", "another", "M"), ["one", "another"], "two failures are both said");
eq(refusals(null, "fatal: no such path 'n.txt' in HEAD", "?"), [], "a new file has no blame");
eq(refusals("fatal: bad revision 'HEAD'", "fatal: no such ref: HEAD", "A"), [], "a repo with no commit");
eq(refusals("nghiêm trọng: tham chiếu sai 'HEAD'", null, "A"), [], "a repo with no commit, git in another language");
eq(refusals(NO, NO, "A"), [NO], "an added file under a filter");
eq(refusals("fatal: unable to read HEAD", null, "M"), ["fatal: unable to read HEAD"], "a changed file has a commit behind it");
eq(refusals(null, null, "M"), [], "nothing refused");

console.log("sources ok");
