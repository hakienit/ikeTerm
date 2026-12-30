// Run: node --experimental-strip-types src/lib/gitRefresh.check.ts
import { release, settle, type Refreshes } from "./gitRefresh.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const held: Refreshes = { "/mine": { running: true }, "/other": { running: true, elsewhere: true }, "/no": { error: "no" } };
const late = { "/mine": { late: true }, "/other": { late: true }, "/no": { late: true } } as const;
eq(settle(held, late), held, "all still late");
eq(settle(held, late) === held, true, "the same object when nothing goes");
eq(settle(held, {}), held, "a folder with no status yet keeps what it holds");
eq(settle(held, { "/mine": {}, "/other": {}, "/no": {} }), { "/mine": { running: true } }, "no longer late: only our own run stays");
eq(release(held), { "/mine": { running: true }, "/no": { error: "no" } }, "the window came back");

console.log("gitRefresh ok");
