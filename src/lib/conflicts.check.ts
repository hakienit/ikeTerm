// Run: node --experimental-strip-types src/lib/conflicts.check.ts
import { conflictCount, parseConflicts, resolvedText, type Pick } from "./conflicts.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const text = ["const a = 1;", "<<<<<<< HEAD", "timeout = 30", "=======", "timeout = 60", "retries = 2", ">>>>>>> feature", "return a;", ""].join("\n");
const segs = parseConflicts(text);
eq(
  segs,
  [
    { kind: "same", text: "const a = 1;\n" },
    { kind: "conflict", ours: "timeout = 30\n", theirs: "timeout = 60\nretries = 2\n", base: null, oursLabel: "HEAD", theirsLabel: "feature" },
    { kind: "same", text: "return a;\n" },
  ],
  "segments",
);
eq(conflictCount(segs), 1, "count");
const picks = (p: Pick) => [null, p, null];
eq(resolvedText(segs, picks(null)), null, "an unpicked conflict leaves no result");
eq(resolvedText(segs, picks("ours")), "const a = 1;\ntimeout = 30\nreturn a;\n", "ours");
eq(resolvedText(segs, picks("theirs")), "const a = 1;\ntimeout = 60\nretries = 2\nreturn a;\n", "theirs");
eq(resolvedText(segs, picks("both")), "const a = 1;\ntimeout = 30\ntimeout = 60\nretries = 2\nreturn a;\n", "both: mine then theirs");
eq(resolvedText(segs, picks({ text: "timeout = 45\n" })), "const a = 1;\ntimeout = 45\nreturn a;\n", "edited by hand");

// diff3 style keeps the common ancestor; CRLF files keep their line ends; a file without a final newline stays so
const diff3 = "<<<<<<< ours\r\nA\r\n||||||| base\r\nO\r\n=======\r\nB\r\n>>>>>>> theirs\r\ntail";
const d = parseConflicts(diff3);
eq(d[0], { kind: "conflict", ours: "A\r\n", theirs: "B\r\n", base: "O\r\n", oursLabel: "ours", theirsLabel: "theirs" }, "diff3 with CRLF");
eq(resolvedText(d, ["theirs", null]), "B\r\ntail", "no final newline added");
// no markers: one plain segment; a lone marker-looking line inside text is not a conflict
eq(parseConflicts("a\nb"), [{ kind: "same", text: "a\nb" }], "plain");
eq(conflictCount(parseConflicts("x\n=======\ny\n")), 0, "a lone separator is text");
// two conflicts
eq(conflictCount(parseConflicts(text + text)), 2, "two");
console.log("conflicts ok");
