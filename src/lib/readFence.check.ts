// Run: node --experimental-strip-types src/lib/readFence.check.ts
import { bashRefused, folderLines, homeFence, openRuns, sameFolders } from "./readFence.ts";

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
const runs = (missing: string | null, more: { off?: boolean; onlyFenced?: boolean } = { onlyFenced: false }) => openRuns({ off: false, missing, ...more });
const open = { say: true, refusesBash: false, offer: true };
const nothing = { say: false, refusesBash: false, offer: false };
for (const missing of ["windows", "bubblewrap", "socat", "os"]) eq(runs(missing), open, missing);
eq(runs(null), nothing, "fenced");
eq(runs(null, { off: true, onlyFenced: false }), { ...open, offer: false }, "turned off by the owner: said, no button");
eq(runs("userns"), { say: false, refusesBash: true, offer: true }, "userns: the commands are refused");
eq(runs("userns", { off: true, onlyFenced: false }), { ...open, offer: false }, "off: no fence whatever the machine lacks");
eq(
  [
    bashRefused({ off: false, missing: "userns" }),
    bashRefused({ off: true, missing: "userns" }),
    bashRefused({ off: false, missing: "bubblewrap" }),
    bashRefused(null),
  ],
  [true, false, false, false],
  "where an agent's Bash does not run",
);
eq(runs("userns", { onlyFenced: true }), nothing, "userns, and the host refuses the run");
eq(runs("windows", { onlyFenced: true }), nothing, "runs are refused");
eq(runs("windows", {}), { ...open, offer: false }, "a host without the choice");
eq(openRuns(null), { ...open, offer: false }, "a host without a sandbox");
console.log("readFence ok");
