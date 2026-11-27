// Run: node --experimental-strip-types src/lib/review.check.ts
import { conflictPrompt, parseDiff, reviewPrompt, sideBySide } from "./review.ts";

const lines = parseDiff("diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -3,3 +3,3 @@\n keep\n-old\n+new\n tail\n@@ -20 +20,2 @@\n+x\n+y");
const got = lines.map((l) => `${l.kind}${l.no ?? ""}`).join(" ");
const want = "meta meta meta meta ctx3 del4 add4 ctx5 meta add20 add21";
if (got !== want) throw new Error(`parseDiff = ${got}, want ${want}`);
// An untracked file's diff ends with a newline: no phantom line after the last added line.
const untracked = parseDiff("diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+only\n");
if (untracked.length !== 6 || untracked[5].no !== 1) throw new Error(`untracked diff has ${untracked.length} lines`);
const p = reviewPrompt([
  { file: "a", line: lines[6], text: "rename" },
  { file: "a", line: lines[5], text: "why removed?" },
]);
if (p !== "Review comments on my changes. Fix each one:\n- a:4, `new`: rename\n- a (old line 4, deleted), `old`: why removed?") throw new Error(p);
console.log("review ok");

const side = sideBySide(parseDiff("@@ -1,4 +1,4 @@\n a\n-b\n-c\n+B\n d\n+e")).map((r) => `${r.left?.text ?? "_"}|${r.right?.text ?? "_"}`);
if (JSON.stringify(side) !== JSON.stringify(["@@ -1,4 +1,4 @@|_", " a| a", "-b|+B", "-c|_", " d| d", "_|+e"]))
  throw new Error(`sideBySide: ${JSON.stringify(side)}`);
const cp = conflictPrompt(["src/a.ts", "b.md"], "main", "feature");
if (
  cp !==
  "Merging feature into main stopped on conflicts. Resolve each conflicted file below: keep the intent of both sides, remove the conflict markers, then stage it with git add. Do not commit; I will finish the merge.\n- src/a.ts\n- b.md"
)
  throw new Error(`conflictPrompt: ${cp}`);
if (!conflictPrompt(["x"], null, null).startsWith("A merge stopped on conflicts.")) throw new Error("conflictPrompt without branches");
console.log("sideBySide ok");
