// Run: node --experimental-strip-types src/lib/quickActions.check.ts
import { actionsFor, fill, modeOf, move } from "./quickActions.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const snippets = [
  { name: "A", text: "a" },
  { name: "B", text: "b", scope: "/r/app" },
  { name: "C", text: "c", mode: "send" as const },
  { name: "D", text: "d", scope: "/r/other" },
];
const app = actionsFor(snippets, "/r/app");
eq(
  app.all.map((s) => s.name),
  ["A", "C", "B"],
  "every-repo actions first, then the repo's own; other repos' left out",
);
eq(
  actionsFor(snippets, null).all.map((s) => s.name),
  ["A", "C"],
  "a tab outside a repo gets only every-repo actions",
);
eq([modeOf(snippets[0]), modeOf(snippets[2])], ["type", "send"], "an old snippet types, as the picker did");
eq(
  fill("test {{branch}} in {{repo}} for {{tab}}", { branch: "fix/x", repo: "/Users/me/demo-fe", tab: "Claude" }),
  "test fix/x in demo-fe for Claude",
  "variables fill in",
);
eq(fill("on {{branch}}", { branch: null, repo: null, tab: "t" }), "on {{branch}}", "an unknown branch leaves the name");
eq(move(["a", "b", "c"], 0, 2), ["b", "c", "a"], "drag down");
eq(move(["a", "b", "c"], 2, 0), ["c", "a", "b"], "drag up");
eq(move(["a"], 0, 5), ["a"], "out of range keeps the list");
console.log("quickActions ok");
