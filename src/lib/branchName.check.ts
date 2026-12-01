// Run: node --experimental-strip-types src/lib/branchName.check.ts
import { branchNameProblem } from "./branchName.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (a !== b) throw new Error(`${what}: ${a} != ${b}`);
};
for (const ok of ["feat/login", "fix-12", "hotfix/IKE-77_x", "release/1.2.3", "tên-tiếng-việt", "a", "user/ike/feature"])
  eq(branchNameProblem(ok), null, `fine: ${ok}`);
eq(branchNameProblem(""), null, "empty is not a mistake yet");
eq(branchNameProblem("  "), null, "blank is not a mistake yet");
for (const bad of [
  "bad name",
  "bad~1",
  "a^b",
  "a:b",
  "a?b",
  "a*b",
  "a[b",
  "a\\b",
  "a..b",
  "a@{1}",
  "@",
  "a//b",
  "-lead",
  ".lead",
  "/lead",
  "trail/",
  "trail.",
  "x.lock",
  "a/.hidden",
  "a.lock/b",
  "tab\there",
])
  eq(typeof branchNameProblem(bad), "string", `refused: ${bad}`);
console.log("branchName ok");
