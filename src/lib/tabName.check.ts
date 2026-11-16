// Run: node --experimental-strip-types src/lib/tabName.check.ts
import { autoName, withLabels } from "./tabName.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const tab = (id: string, over: object = {}) => ({ id, title: "Shell", command: [], repo: "/r/app", cwd: null, pid: 1, exited: false, run: 0, ...over });
const claude = (id: string, over: object = {}) => tab(id, { title: "Claude", command: ["claude"], ...over });
const agent = (name: string | null) => ({ status: "idle", sessionId: "s", name, since: 0 });

// Claude: the task (topic) wins, then the session name, then the preset.
eq(autoName(claude("a", { topic: "Fix login" }), agent("x"), undefined), "Fix login", "topic");
eq(autoName(claude("a"), agent("Refactor"), undefined), "Refactor", "session name");
eq(autoName(claude("a"), undefined, undefined), "Claude", "preset");
// Shell: folder, plus the running command.
eq(autoName(tab("a"), undefined, { cwd: "/r/app/web", command: null }), "web", "cwd");
eq(autoName(tab("a"), undefined, { cwd: "/r/app/web", command: "npm run dev" }), "web · npm run dev", "cwd and command");
eq(autoName(tab("a", { cwd: "/w/app/t1" }), undefined, undefined), "t1", "falls back to the tab folder");
eq(autoName(tab("a", { repo: null }), undefined, undefined), "Shell", "no folder known");
// A manual name beats everything.
eq(autoName(claude("a", { topic: "Fix login", name: " Mine " }), agent("x"), undefined), "Mine", "manual name");
eq(autoName(claude("a", { topic: "Fix login", name: "  " }), undefined, undefined), "Fix login", "blank manual name is ignored");

// Same name twice in one repo: the later one gets a number. Other repos and unique names stay plain.
const labels = (tabs: ReturnType<typeof tab>[]) => withLabels(tabs, {}, {}).map((t) => t.title);
eq(labels([claude("a"), claude("b"), claude("c")]), ["Claude", "Claude (2)", "Claude (3)"], "duplicates numbered");
eq(labels([claude("a"), claude("b", { repo: "/other" })]), ["Claude", "Claude"], "other repo");
eq(labels([claude("a", { topic: "A" }), claude("b", { topic: "B" })]), ["A", "B"], "distinct stay plain");
// Numbers follow creation order, so swapping two panes keeps each tab's own name.
const swapped = withLabels([claude("b", { seq: 2 }), claude("a", { seq: 1 })], {}, {}).map((t) => [t.id, t.title]);
eq(
  swapped,
  [
    ["b", "Claude (2)"],
    ["a", "Claude"],
  ],
  "numbers stay with the tab",
);
console.log("tabName ok");
