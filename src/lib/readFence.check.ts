// Run: node --experimental-strip-types src/lib/readFence.check.ts
import { folderLines, homeFence, sameFolders } from "./readFence.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
eq(folderLines("  ~/a \n\n/b\n~/a\n"), ["~/a", "/b"], "trim, blank, duplicate");
eq(folderLines(""), [], "empty");
eq(sameFolders(["a", "b"], ["a", "b"]), true, "same");
eq(sameFolders(["a"], []), false, "different");
eq(homeFence(false, null), "fenced", "fenced");
eq(homeFence(true, "windows"), "windows", "windows");
eq(homeFence(true, "bubblewrap"), "open", "no bubblewrap");
eq(homeFence(true, undefined), "open", "sandbox off");
console.log("readFence ok");
