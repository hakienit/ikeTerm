// Run: node --experimental-strip-types src/lib/review.check.ts
import { parseDiff, reviewPrompt } from "./review.ts";

const lines = parseDiff("diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -3,3 +3,3 @@\n keep\n-old\n+new\n tail\n@@ -20 +20,2 @@\n+x\n+y");
const got = lines.map((l) => `${l.kind}${l.no ?? ""}`).join(" ");
const want = "meta meta meta meta ctx3 del4 add4 ctx5 meta add20 add21";
if (got !== want) throw new Error(`parseDiff = ${got}, want ${want}`);
const p = reviewPrompt([
  { file: "a", line: lines[6], text: "rename" },
  { file: "a", line: lines[5], text: "why removed?" },
]);
if (p !== "Review comments on my changes. Fix each one:\n- a:4, `new`: rename\n- a (old line 4, deleted), `old`: why removed?") throw new Error(p);
console.log("review ok");
