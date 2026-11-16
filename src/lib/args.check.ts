// Run: node --experimental-strip-types src/lib/args.check.ts
import { joinArgs, splitArgs } from "./args.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

eq(splitArgs("  claude   --model x "), ["claude", "--model", "x"], "spaces between words");
eq(splitArgs(`claude --append-system-prompt "be brief" 'it''s'`), ["claude", "--append-system-prompt", "be brief", "it", "s"], "quotes keep spaces");
eq(splitArgs(""), [], "empty");
for (const argv of [
  ["claude", "--model", "claude-haiku-5-5"],
  ["zed", "a b"],
  ["x", 'say "hi"'],
  ["x", ""],
])
  eq(splitArgs(joinArgs(argv)), argv, `round trip ${JSON.stringify(argv)}`);
console.log("args ok");
